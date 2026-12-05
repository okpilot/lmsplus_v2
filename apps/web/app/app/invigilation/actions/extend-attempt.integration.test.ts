import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupReferenceData,
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  type ReferenceIds,
  seedReferenceData,
  signInAs,
} from '@/lib/integration-support/harness'
import { extendAttempt } from './extend-attempt'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = (t: string) => `int-xa-${t}-${suffix}@test.local`
const NOT_RUNNING = 'Time can no longer be added to this attempt. Reload to see its current state.'
const LIMIT = 'This extension would go past the 30 min limit. Reload to see the time already added.'

let orgId: string
let refs: ReferenceIds
const userIds: string[] = []
const id = {} as Record<'adm' | 'ins', string>
let n = 0

type Scene = { sid: string; sess: string; codeId: string; stu: string }

async function scene(startedAgoMs = 60_000): Promise<Scene> {
  n += 1
  const stu = await createTestUser({
    admin,
    orgId,
    email: email(`stu${n}`),
    password,
    role: 'student',
  })
  userIds.push(stu)
  const sitting = await admin
    .from('exam_sittings')
    .insert({
      organization_id: orgId,
      scheduled_at: new Date(Date.now() - 2000).toISOString(),
      mode: 'remote',
      invigilator_id: id.ins,
      created_by: id.adm,
      started_at: new Date(Date.now() - 2000).toISOString(),
      started_by: id.adm,
    })
    .select('id')
    .single()
  if (sitting.error || !sitting.data) throw new Error(`sitting: ${sitting.error?.message}`)
  const sid = sitting.data.id as string
  const cand = await admin
    .from('exam_sitting_candidates')
    .insert({ organization_id: orgId, sitting_id: sid, user_id: stu })
  if (cand.error) throw new Error(`candidate: ${cand.error.message}`)
  const entry = await admin
    .from('exam_sitting_entries')
    .insert({
      organization_id: orgId,
      sitting_id: sid,
      user_id: stu,
      subject_id: refs.subjectId,
    })
    .select('id')
    .single()
  if (entry.error || !entry.data) throw new Error(`entry: ${entry.error?.message}`)
  const sess = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: stu,
      mode: 'internal_exam',
      subject_id: refs.subjectId,
      config: { pass_mark: 75, question_ids: [] },
      total_questions: 0,
      time_limit_seconds: 1800,
      started_at: new Date(Date.now() - startedAgoMs).toISOString(),
      ended_at: null,
    })
    .select('id')
    .single()
  if (sess.error || !sess.data) throw new Error(`session: ${sess.error?.message}`)
  const code = await admin
    .from('internal_exam_codes')
    .insert({
      code: `XA${suffix}${Math.random().toString(36).slice(2, 8)}`,
      subject_id: refs.subjectId,
      student_id: stu,
      issued_by: id.adm,
      organization_id: orgId,
      sitting_entry_id: entry.data.id,
      expires_at: new Date(Date.now() + 7_200_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sess.data.id,
    })
    .select('id')
    .single()
  if (code.error || !code.data) throw new Error(`code: ${code.error?.message}`)
  return { sid, sess: sess.data.id as string, codeId: code.data.id as string, stu }
}

async function extra(sess: string): Promise<number> {
  const r = await admin.from('quiz_sessions').select('extra_seconds').eq('id', sess).single()
  if (r.error || !r.data) throw new Error(`session read: ${r.error?.message}`)
  return r.data.extra_seconds as number
}

describe('extendAttempt (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-xa ${suffix}`, slug: `int-xa-${suffix}` })
    const mk = async (t: keyof typeof id, role: 'admin' | 'instructor') => {
      id[t] = await createTestUser({ admin, orgId, email: email(t), password, role })
      userIds.push(id[t])
    }
    await mk('adm', 'admin')
    await mk('ins', 'instructor')
    refs = await seedReferenceData({
      admin,
      subjectCode: `XA${suffix}`,
      subjectName: `Xa ${suffix}`,
      topicCode: `XA${suffix}-01`,
      topicName: `Xa Topic ${suffix}`,
    })
    const cfg = await admin.from('exam_configs').insert({
      organization_id: orgId,
      subject_id: refs.subjectId,
      enabled: true,
      total_questions: 10,
      time_limit_seconds: 1800,
      pass_mark: 75,
    })
    if (cfg.error) throw new Error(`exam_configs: ${cfg.error.message}`)
  })

  afterAll(async () => {
    const errors: string[] = []
    try {
      await cleanupTestData({ admin, orgId, userIds })
    } catch (e) {
      errors.push(`cleanupTestData: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (errors.length === 0 && refs) {
      try {
        await cleanupReferenceData({ admin, refs: [refs] })
      } catch (e) {
        errors.push(`cleanupReferenceData: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  it('extends a running attempt by 5 min as the invigilator', async () => {
    const sc = await scene()
    await signInAs(email('ins'), password)
    await expect(
      extendAttempt({ sessionId: sc.sess, sittingId: sc.sid, seconds: 300, reason: 'slow laptop' }),
    ).resolves.toEqual({ success: true })
    expect(await extra(sc.sess)).toBe(300)
  })

  it('extension_limit: an attempt at the 30 min cap is refused with the limit message', async () => {
    const sc = await scene()
    const set = await admin.from('quiz_sessions').update({ extra_seconds: 1800 }).eq('id', sc.sess)
    if (set.error) throw new Error(`cap setup: ${set.error.message}`)
    await signInAs(email('ins'), password)
    await expect(
      extendAttempt({ sessionId: sc.sess, sittingId: sc.sid, seconds: 300, reason: 'more' }),
    ).resolves.toEqual({ success: false, error: LIMIT })
    expect(await extra(sc.sess)).toBe(1800)
  })

  it('attempt_not_running: an attempt whose clock passed 0:00 is refused and unchanged', async () => {
    const sc = await scene(2 * 3600_000)
    await signInAs(email('ins'), password)
    await expect(
      extendAttempt({ sessionId: sc.sess, sittingId: sc.sid, seconds: 300, reason: 'late' }),
    ).resolves.toEqual({ success: false, error: NOT_RUNNING })
    expect(await extra(sc.sess)).toBe(0)
  })
})
