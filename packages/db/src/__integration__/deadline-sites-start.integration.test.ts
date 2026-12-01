import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { seedQuestions, seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

/**
 * #1778 3.12b: start_internal_exam_session auto-completes an overdue same-subject session only past its extended deadline.
 */
const admin = getAdminClient()
const suffix = fixtureSuffix()
const PW = 'test-pass-123'

type Res = { data: unknown; error: { message: string; code?: string } | null }
const msg = (r: Res) => r.error?.message ?? 'ok'
const must = <T = Record<string, unknown>>(r: Res, label: string): T => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).not.toBeNull()
  return r.data as T
}

describe('RPC: start_internal_exam_session honours extra_seconds on the overdue sweep (#1778 3.12b)', () => {
  let orgId: string
  let adminId: string
  let subjectId: string
  let questionId: string
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let n = 0
  const userIds: string[] = []

  async function student(tag: string) {
    const email = `${tag}-${++n}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId, email, password: PW, role: 'student' })
    userIds.push(id)
    return { id, client: await getAuthenticatedClient({ email, password: PW }) }
  }
  type Stu = Awaited<ReturnType<typeof student>>

  /** Open sitting + candidate + entry + live code for the student. */
  async function openWorld(s: Stu) {
    const openedAt = new Date().toISOString()
    const sitting = must<{ id: string }>(
      await admin
        .from('exam_sittings')
        .insert({
          organization_id: orgId,
          scheduled_at: openedAt,
          started_at: openedAt,
          started_by: adminId,
          mode: 'remote',
          invigilator_id: adminId,
          created_by: adminId,
        })
        .select('id')
        .single(),
      'sitting',
    )
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: orgId, sitting_id: sitting.id, user_id: s.id })
        .select('id')
        .single(),
      'candidate',
    )
    const entry = must<{ id: string }>(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: orgId,
          sitting_id: sitting.id,
          user_id: s.id,
          subject_id: subjectId,
          id_checked_at: openedAt,
          id_checked_by: adminId,
          admitted_at: openedAt,
          admitted_by: adminId,
        })
        .select('id')
        .single(),
      'entry',
    )
    const code = must<{ id: string; code: string }>(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `DX${suffix}${++n}`.slice(0, 30),
          subject_id: subjectId,
          student_id: s.id,
          issued_by: adminId,
          organization_id: orgId,
          sitting_entry_id: entry.id,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
        })
        .select('id, code')
        .single(),
      'code',
    )
    return { entryId: entry.id, codeId: code.id, code: code.code }
  }
  const consumedAt = async (codeId: string) =>
    must<{ consumed_at: string | null }>(
      await admin.from('internal_exam_codes').select('consumed_at').eq('id', codeId).single(),
      'code row',
    ).consumed_at
  const sessionsOf = async (studentId: string) =>
    must<Array<{ id: string; ended_at: string | null }>>(
      await admin
        .from('quiz_sessions')
        .select('id, ended_at')
        .eq('student_id', studentId)
        .eq('mode', 'internal_exam')
        .is('deleted_at', null),
      'sessions',
    )
  const redeem = (s: Stu, code: string) =>
    s.client.rpc('start_internal_exam_session', {
      p_code: code,
      p_declaration_version: 'remote-v1',
    }) as unknown as Promise<Res>

  beforeAll(async () => {
    orgId = await createTestOrg({
      admin,
      name: `Deadline Start ${suffix}`,
      slug: `dl-st-${suffix}`,
    })
    adminId = await createTestUser({
      admin,
      orgId,
      email: `dl-adm-${suffix}@test.local`,
      password: PW,
      role: 'admin',
    })
    userIds.push(adminId)
    refs = await seedReferenceData({
      admin,
      subjectCode: `DLA${suffix}`,
      subjectName: `Deadline Start ${suffix}`,
      topicCode: `DLA${suffix}-01`,
      topicName: `Deadline Start Topic ${suffix}`,
    })
    subjectId = refs.subjectId
    await seedQuestions({
      admin,
      orgId,
      createdBy: adminId,
      subjectId,
      topicId: refs.topicId,
      count: 5,
    })
    const { data: qs, error: qErr } = await admin
      .from('questions')
      .select('id')
      .eq('subject_id', subjectId)
      .is('deleted_at', null)
      .limit(1)
    if (qErr || !qs?.[0]) throw new Error(`question lookup: ${qErr?.message}`)
    questionId = qs[0].id
    const { data: cfg, error } = await admin
      .from('exam_configs')
      .insert({
        organization_id: orgId,
        subject_id: subjectId,
        enabled: true,
        total_questions: 1,
        time_limit_seconds: 1800,
        pass_mark: 75,
      })
      .select('id')
      .single()
    if (error || !cfg) throw new Error(`exam_config: ${error?.message}`)
    const d = await admin.from('exam_config_distributions').insert({
      exam_config_id: cfg.id,
      topic_id: refs.topicId,
      subtopic_id: null,
      question_count: 1,
    })
    if (d.error) throw new Error(`distribution: ${d.error.message}`)
  })

  afterAll(async () => {
    const errors: unknown[] = []
    try {
      await cleanupTestData({ admin, orgId, userIds })
    } catch (e) {
      errors.push(e)
    }
    if (errors.length === 0) {
      try {
        await cleanupReferenceData({ admin, refs: [refs] })
      } catch (e) {
        errors.push(e)
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'teardown failed')
  })

  async function priorSession(s: Stu, age: number, extra: number) {
    const row = must<{ id: string }>(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: orgId,
          student_id: s.id,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { pass_mark: 75, question_ids: [questionId] },
          total_questions: 1,
          time_limit_seconds: 60,
          extra_seconds: extra,
          started_at: new Date(Date.now() - age * 1000).toISOString(),
        })
        .select('id')
        .single(),
      'prior session',
    )
    return row.id
  }

  it('AC13: a same-subject session inside its extended window is not auto-completed and the start raises active_session_exists', async () => {
    const s = await student('dl-inside')
    const w = await openWorld(s)
    const old = await priorSession(s, 60 + 100, 600)
    expect(msg(await redeem(s, w.code))).toBe('active_session_exists')
    expect(await consumedAt(w.codeId)).toBeNull()
    const sessions = await sessionsOf(s.id)
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({ id: old, ended_at: null })
  })

  it('AC13: past the extended deadline the session is auto-completed and the start proceeds', async () => {
    const s = await student('dl-past')
    const w = await openWorld(s)
    const old = await priorSession(s, 60 + 631, 600)
    expect(msg(await redeem(s, w.code))).toBe('ok')
    const sessions = await sessionsOf(s.id)
    expect(sessions).toHaveLength(2)
    expect(sessions.find((r) => r.id === old)?.ended_at).not.toBeNull()
  })
})
