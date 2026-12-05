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
import { endAttempt } from './end-attempt'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = (t: string) => `int-ea-${t}-${suffix}@test.local`
const NOT_RUNNING = 'This attempt can no longer be ended here. Reload to see its current state.'

let orgId: string
let refs: ReferenceIds
const userIds: string[] = []
const id = {} as Record<'adm' | 'ins' | 'stu', string>

type Scene = { sid: string; sess: string; codeId: string }

async function scene(): Promise<Scene> {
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
    .insert({ organization_id: orgId, sitting_id: sid, user_id: id.stu })
  if (cand.error) throw new Error(`candidate: ${cand.error.message}`)
  const entry = await admin
    .from('exam_sitting_entries')
    .insert({
      organization_id: orgId,
      sitting_id: sid,
      user_id: id.stu,
      subject_id: refs.subjectId,
    })
    .select('id')
    .single()
  if (entry.error || !entry.data) throw new Error(`entry: ${entry.error?.message}`)
  const sess = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: id.stu,
      mode: 'internal_exam',
      subject_id: refs.subjectId,
      config: { pass_mark: 75, question_ids: [] },
      total_questions: 0,
      time_limit_seconds: 1800,
      started_at: new Date(Date.now() - 60_000).toISOString(),
      ended_at: null,
    })
    .select('id')
    .single()
  if (sess.error || !sess.data) throw new Error(`session: ${sess.error?.message}`)
  const code = await admin
    .from('internal_exam_codes')
    .insert({
      code: `EA${suffix}${Math.random().toString(36).slice(2, 8)}`,
      subject_id: refs.subjectId,
      student_id: id.stu,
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
  return { sid, sess: sess.data.id as string, codeId: code.data.id as string }
}

async function sessionRow(sess: string) {
  const r = await admin
    .from('quiz_sessions')
    .select('ended_at, voided_at, end_reason, end_actor')
    .eq('id', sess)
    .single()
  if (r.error || !r.data) throw new Error(`session read: ${r.error?.message}`)
  return r.data
}

async function auditCount(): Promise<number> {
  const r = await admin
    .from('audit_events')
    .select('id')
    .eq('organization_id', orgId)
    .eq('event_type', 'internal_exam.attempt_ended')
  if (r.error) throw new Error(`audit: ${r.error.message}`)
  return (r.data ?? []).length
}

describe('endAttempt (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-ea ${suffix}`, slug: `int-ea-${suffix}` })
    const mk = async (t: keyof typeof id, role: 'admin' | 'instructor' | 'student') => {
      id[t] = await createTestUser({ admin, orgId, email: email(t), password, role })
      userIds.push(id[t])
    }
    await mk('adm', 'admin')
    await mk('ins', 'instructor')
    await mk('stu', 'student')
    refs = await seedReferenceData({
      admin,
      subjectCode: `EA${suffix}`,
      subjectName: `Ea ${suffix}`,
      topicCode: `EA${suffix}-01`,
      topicName: `Ea Topic ${suffix}`,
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

  it('technical: ends and voids the session, voids the code, writes the audit row', async () => {
    const sc = await scene()
    await signInAs(email('ins'), password)
    const before = await auditCount()
    await expect(
      endAttempt({ sessionId: sc.sess, sittingId: sc.sid, reason: 'technical', text: 'power cut' }),
    ).resolves.toEqual({ success: true })
    const row = await sessionRow(sc.sess)
    expect(row.ended_at).not.toBeNull()
    expect(row.voided_at).not.toBeNull()
    expect(row.end_reason).not.toBeNull()
    expect(row.end_actor).toBe('invigilator')
    const code = await admin
      .from('internal_exam_codes')
      .select('void_reason')
      .eq('id', sc.codeId)
      .single()
    expect(code.data?.void_reason).toBe('attempt_ended_technical')
    expect(await auditCount()).toBe(before + 1)
  })

  it('misconduct: ends and voids the session as the invigilator', async () => {
    const sc = await scene()
    await signInAs(email('ins'), password)
    const before = await auditCount()
    await expect(
      endAttempt({ sessionId: sc.sess, sittingId: sc.sid, reason: 'misconduct', text: 'phone' }),
    ).resolves.toEqual({ success: true })
    const row = await sessionRow(sc.sess)
    expect(row.ended_at).not.toBeNull()
    expect(row.voided_at).not.toBeNull()
    expect(row.end_reason).not.toBeNull()
    expect(row.end_actor).toBe('invigilator')
    expect(await auditCount()).toBe(before + 1)
  })

  it('attempt_not_running: a second end of the same attempt is refused and changes nothing', async () => {
    const sc = await scene()
    await signInAs(email('ins'), password)
    await expect(
      endAttempt({ sessionId: sc.sess, sittingId: sc.sid, reason: 'technical', text: 'first' }),
    ).resolves.toEqual({ success: true })
    const after = await sessionRow(sc.sess)
    const audits = await auditCount()
    await expect(
      endAttempt({ sessionId: sc.sess, sittingId: sc.sid, reason: 'misconduct', text: 'second' }),
    ).resolves.toEqual({ success: false, error: NOT_RUNNING })
    expect(await sessionRow(sc.sess)).toEqual(after)
    expect(await auditCount()).toBe(audits)
  })
})
