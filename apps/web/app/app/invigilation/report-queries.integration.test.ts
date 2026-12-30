import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupReferenceData,
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  getAuthenticatedClient,
  type ReferenceIds,
  seedQuestions,
  seedReferenceData,
  signInAs,
} from '@/lib/integration-support/harness'
import { getInvigilationReportQuestions, getInvigilationReportSummary } from './report-queries'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = (t: string) => `int-irp-${t}-${suffix}@test.local`
const MISSING = '00000000-0000-4000-a000-0000000000ff'
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Role = 'admin' | 'instructor' | 'student'
type SceneOpts = {
  invigilator?: string
  ended?: boolean
  mode?: 'internal_exam' | 'quick_quiz'
  voided?: boolean
  deleteCode?: boolean
  deleteEntry?: boolean
}
type Scene = { sid: string; sess: string }

let orgId: string
let foreignOrgId: string
let refs: ReferenceIds
let questionIds: string[] = []
const userIds: string[] = []
const foreignUserIds: string[] = []
const id = {} as Record<string, string>
const clients = {} as Record<string, Client>

async function mk(t: string, role: Role, org = orgId, bucket = userIds) {
  id[t] = await createTestUser({ admin, orgId: org, email: email(t), password, role })
  bucket.push(id[t])
  clients[t] = await getAuthenticatedClient({ email: email(t), password })
}

function must<T>(r: { data: T; error: { message: string } | null }, label: string): NonNullable<T> {
  if (r.error || r.data == null) throw new Error(`${label}: ${r.error?.message ?? 'no data'}`)
  return r.data
}

function need<T>(m: Record<string, T>, k: string): T {
  const v = m[k]
  if (v === undefined) throw new Error(`missing ${k}`)
  return v
}

let n = 0
async function scene(o: SceneOpts = {}): Promise<Scene> {
  const stu = await createTestUser({
    admin,
    orgId,
    email: `int-irp-c${n++}-${suffix}@test.local`,
    password,
    role: 'student',
    fullName: `Candidate ${n} ${suffix}`,
  })
  userIds.push(stu)
  const sitting = must(
    await admin
      .from('exam_sittings')
      .insert({
        organization_id: orgId,
        scheduled_at: new Date(Date.now() - 2000).toISOString(),
        mode: 'remote',
        invigilator_id: o.invigilator ?? id.insA,
        created_by: id.adm,
        started_at: new Date(Date.now() - 2000).toISOString(),
        started_by: id.adm,
      })
      .select('id')
      .single(),
    'sitting',
  )
  const sid = sitting.id as string
  must(
    await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgId, sitting_id: sid, user_id: stu })
      .select('id')
      .single(),
    'candidate',
  )
  const entry = must(
    await admin
      .from('exam_sitting_entries')
      .insert({
        organization_id: orgId,
        sitting_id: sid,
        user_id: stu,
        subject_id: refs.subjectId,
        ...(o.deleteEntry ? { deleted_at: new Date().toISOString() } : {}),
      })
      .select('id')
      .single(),
    'entry',
  )
  const ended = o.ended ?? true
  const sess = must(
    await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: stu,
        mode: o.mode ?? 'internal_exam',
        subject_id: refs.subjectId,
        config: { pass_mark: 75, question_ids: questionIds },
        total_questions: 2,
        started_at: new Date(Date.now() - 3_600_000).toISOString(),
        ended_at: ended ? new Date(Date.now() - 1_800_000).toISOString() : null,
        ...(ended && !o.voided ? { correct_count: 1, score_percentage: 50, passed: false } : {}),
        ...(o.voided ? { voided_at: new Date().toISOString() } : {}),
      })
      .select('id')
      .single(),
    'session',
  )
  must(
    await admin
      .from('internal_exam_codes')
      .insert({
        code: `IR${suffix}${Math.random().toString(36).slice(2, 8)}`,
        subject_id: refs.subjectId,
        student_id: stu,
        issued_by: id.adm,
        organization_id: orgId,
        sitting_entry_id: entry.id,
        expires_at: new Date(Date.now() + 7_200_000).toISOString(),
        consumed_at: new Date().toISOString(),
        consumed_session_id: sess.id,
        ...(o.deleteCode ? { deleted_at: new Date().toISOString() } : {}),
      })
      .select('id')
      .single(),
    'code',
  )
  const ans = await admin.from('quiz_session_answers').insert([
    {
      session_id: sess.id,
      question_id: questionIds[0],
      selected_option_id: 'b',
      is_correct: true,
      response_time_ms: 1000,
      answered_at: new Date(Date.now() - 3_000_000).toISOString(),
    },
    {
      session_id: sess.id,
      question_id: questionIds[1],
      selected_option_id: 'a',
      is_correct: false,
      response_time_ms: 1000,
      answered_at: new Date(Date.now() - 2_900_000).toISOString(),
    },
  ])
  if (ans.error) throw new Error(`answers: ${ans.error.message}`)
  return { sid, sess: sess.id as string }
}

const summaryOf = (c: Client, sess: string) =>
  c.rpc('get_invigilation_report_session', { p_session_id: sess })
const answersOf = (c: Client, sess: string) =>
  c.rpc('list_invigilation_report_answers', { p_session_id: sess })
const questionsOf = (c: Client, sess: string, ids: string[]) =>
  c.rpc('list_invigilation_report_questions', { p_session_id: sess, p_question_ids: ids })

describe('invigilation attempt report (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-irp ${suffix}`, slug: `int-irp-${suffix}` })
    foreignOrgId = await createTestOrg({
      admin,
      name: `int-irp-f ${suffix}`,
      slug: `int-irp-f-${suffix}`,
    })
    await mk('adm', 'admin')
    await mk('insA', 'instructor')
    await mk('insB', 'instructor')
    await mk('stu', 'student')
    await mk('fIns', 'instructor', foreignOrgId, foreignUserIds)
    await mk('fAdm', 'admin', foreignOrgId, foreignUserIds)
    refs = await seedReferenceData({
      admin,
      subjectCode: `IR${suffix}`.slice(0, 20),
      subjectName: `Irp ${suffix}`,
      topicCode: `IR${suffix}-01`.slice(0, 20),
      topicName: `Irp Topic ${suffix}`,
    })
    const q = await seedQuestions({
      admin,
      orgId,
      createdBy: need(id, 'adm'),
      subjectId: refs.subjectId,
      topicId: refs.topicId,
      count: 3,
    })
    questionIds = q.questionIds
  })

  afterAll(async () => {
    await cleanupTestData({ admin, orgId, userIds })
    await cleanupTestData({ admin, orgId: foreignOrgId, userIds: foreignUserIds })
    await cleanupReferenceData({ admin, refs: [refs] })
  })

  describe('reads', () => {
    it('lets the assigned instructor read summary, answers and keyed questions', async () => {
      const sc = await scene()
      await signInAs(email('insA'), password)
      const s = await getInvigilationReportSummary(sc.sess)
      expect(s).toMatchObject({
        sessionId: sc.sess,
        sittingId: sc.sid,
        mode: 'internal_exam',
        correctCount: 1,
        scorePercentage: 50,
        voided: false,
      })
      const r = await getInvigilationReportQuestions({ sessionId: sc.sess, page: 1 })
      if (!r.ok) throw new Error('questions read failed')
      expect(r.totalCount).toBe(2)
      const first = r.questions[0]
      expect(first).toMatchObject({ questionType: 'multiple_choice', correctOptionId: 'b' })
    })

    it('lets an admin read any sitting of the org, including another instructor sitting', async () => {
      const sc = await scene({ invigilator: id.insB })
      const r = await summaryOf(need(clients, 'adm'), sc.sess)
      expect(r.error).toBeNull()
      expect(r.data).toHaveLength(1)
    })

    it('returns only the session answers, ordered, with is_correct', async () => {
      const sc = await scene()
      const r = await answersOf(need(clients, 'insA'), sc.sess)
      expect(r.error).toBeNull()
      const rows = r.data as { question_id: string; is_correct: boolean | null }[]
      expect(rows.map((x) => x.question_id)).toEqual([questionIds[0], questionIds[1]])
      expect(rows.map((x) => x.is_correct)).toEqual([true, false])
    })
  })

  describe('guard: every RPC raises the same token', () => {
    const cases: [string, () => Promise<{ sess: string; client: string }>, string][] = [
      [
        'non-assigned instructor',
        async () => ({ sess: (await scene()).sess, client: 'insB' }),
        'sitting_not_found',
      ],
      [
        'foreign-org instructor',
        async () => ({ sess: (await scene()).sess, client: 'fIns' }),
        'not_staff|sitting_not_found',
      ],
      [
        'foreign-org admin',
        async () => ({ sess: (await scene()).sess, client: 'fAdm' }),
        'sitting_not_found',
      ],
      ['student', async () => ({ sess: (await scene()).sess, client: 'stu' }), 'not_staff'],
      [
        'unended session',
        async () => ({ sess: (await scene({ ended: false })).sess, client: 'insA' }),
        'sitting_not_found',
      ],
      [
        'non-internal_exam session',
        async () => ({ sess: (await scene({ mode: 'quick_quiz' })).sess, client: 'insA' }),
        'sitting_not_found',
      ],
      [
        'soft-deleted code',
        async () => ({ sess: (await scene({ deleteCode: true })).sess, client: 'insA' }),
        'sitting_not_found',
      ],
      [
        'soft-deleted entry',
        async () => ({ sess: (await scene({ deleteEntry: true })).sess, client: 'insA' }),
        'sitting_not_found',
      ],
      ['unknown session id', async () => ({ sess: MISSING, client: 'insA' }), 'sitting_not_found'],
    ]
    it.each(cases)('%s is refused by all four reads', async (_label, setup, token) => {
      const { sess, client } = await setup()
      const c = need(clients, client)
      const results = await Promise.all([
        summaryOf(c, sess),
        answersOf(c, sess),
        questionsOf(c, sess, [questionIds[0] as string]),
        c.rpc('get_invigilation_report_answer_keys', { p_session_id: sess }),
      ])
      for (const r of results) expect(r.error?.message).toMatch(new RegExp(`^(${token})$`))
    })

    it('refuses a soft-deleted staff user', async () => {
      const sc = await scene()
      await mk('gone', 'instructor')
      await admin.from('users').update({ deleted_at: new Date().toISOString() }).eq('id', id.gone)
      const r = await summaryOf(clients.gone as Client, sc.sess)
      expect(r.error?.message).toMatch(/^(not_staff|not_authenticated)$/)
    })

    it('refuses anon', async () => {
      const sc = await scene()
      const anon = await getAuthenticatedClient({ email: email('insA'), password })
      // Only this session: the other tests use another sign-in of the same person.
      await anon.auth.signOut({ scope: 'local' })
      const r = await summaryOf(anon, sc.sess)
      expect(r.error).not.toBeNull()
    })
  })

  describe('voided attempt', () => {
    it('returns NULL score fields and voided_at, and the stored is_correct per answer', async () => {
      const sc = await scene({ voided: true })
      const s = await summaryOf(clients.insA as Client, sc.sess)
      expect(s.error).toBeNull()
      const row = (s.data as Record<string, unknown>[])[0]
      expect(row).toMatchObject({
        correct_count: null,
        score_percentage: null,
        passed: null,
      })
      expect(row?.voided_at).not.toBeNull()
      const a = await answersOf(clients.insA as Client, sc.sess)
      expect((a.data as { is_correct: boolean | null }[]).map((x) => x.is_correct)).toEqual([
        true,
        false,
      ])
    })

    it('opens the summary read-only with no score', async () => {
      const sc = await scene({ voided: true })
      await signInAs(email('insA'), password)
      const s = await getInvigilationReportSummary(sc.sess)
      expect(s).toMatchObject({ voided: true, passed: null })
    })

    it('returns the answer keys from the keys RPC like any ended attempt', async () => {
      const sc = await scene({ voided: true })
      const r = await (clients.insA as Client).rpc('get_invigilation_report_answer_keys', {
        p_session_id: sc.sess,
      })
      expect(r.error).toBeNull()
      expect(r.data).not.toEqual([])
      expect(JSON.stringify(r.data)).toContain(questionIds[0] as string)
    })

    it('returns the questions with their correct keys through getInvigilationReportQuestions', async () => {
      const sc = await scene({ voided: true })
      await signInAs(email('insA'), password)
      const r = await getInvigilationReportQuestions({ sessionId: sc.sess, page: 1 })
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(r.questions).toHaveLength(2)
      expect(r.questions[0]).toMatchObject({ correctOptionId: 'b' })
    })
  })

  describe('question-id oracle', () => {
    it('returns no row for a question the session never answered', async () => {
      const sc = await scene()
      const r = await questionsOf(clients.insA as Client, sc.sess, [questionIds[2] as string])
      expect(r.error).toBeNull()
      expect(r.data).toEqual([])
    })

    it('rejects an empty id list and more than 500 ids with invalid_input', async () => {
      const sc = await scene()
      const many = Array.from({ length: 501 }, () => questionIds[0] as string)
      expect((await questionsOf(clients.insA as Client, sc.sess, many)).error?.message).toBe(
        'invalid_input',
      )
      expect((await questionsOf(clients.insA as Client, sc.sess, [])).error?.message).toBe(
        'invalid_input',
      )
    })

    it('does not return correct_option_id from the questions RPC', async () => {
      const sc = await scene()
      const r = await questionsOf(clients.insA as Client, sc.sess, [questionIds[0] as string])
      const row = (r.data as Record<string, unknown>[])[0]
      expect(row).toBeDefined()
      expect(row).not.toHaveProperty('correct_option_id')
    })
  })

  describe('app layer', () => {
    it('refuses a student caller by redirecting to the dashboard', async () => {
      const sc = await scene()
      await signInAs(email('stu'), password)
      await expect(getInvigilationReportSummary(sc.sess)).rejects.toThrow(
        'NEXT_REDIRECT:/app/dashboard',
      )
    })

    it('returns not found for a non-assigned instructor', async () => {
      const sc = await scene()
      await signInAs(email('insB'), password)
      await expect(getInvigilationReportSummary(sc.sess)).rejects.toThrow('NEXT_NOT_FOUND')
    })
  })
})
