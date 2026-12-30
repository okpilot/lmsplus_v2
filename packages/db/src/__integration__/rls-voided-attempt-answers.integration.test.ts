import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { seedTypedQuestions, type TypedQuestionIds } from './quiz-progress-questions'
import { seedReferenceData } from './seed'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

const admin = getAdminClient()
const PW = 'test-pass-123'
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Row = Record<string, unknown>
type Student = { id: string; client: Client }

const OWN_FN = 'get_own_voided_answers'

/**
 * A student reads no right-or-wrong of the own answers of a voided internal-exam attempt
 * (R-ASSESS-04, R-ASSESS-08, Decisions 289, 400). Staff and the service role read everything.
 */
describe('own answers of a voided attempt', () => {
  const suffix = fixtureSuffix()
  let org = ''
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let q: TypedQuestionIds
  let adminClient: Client
  let adminId = ''
  const userIds: string[] = []
  let n = 0

  let s: Student
  let other: Student
  let voided = ''
  let normal = ''
  let softDeletedVoided = ''
  let softDeletedRows: { answerIds: string[]; responseIds: string[] }
  let nullSessionResponse = ''
  let voidedAnswerIds: string[] = []
  let voidedResponseIds: string[] = []
  let normalAnswerId = ''
  let normalResponseId = ''
  let beforeVoid: { answers: number; responses: number }

  async function mkUser(role: 'admin' | 'student'): Promise<Student> {
    const email = `va-${role}${++n}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: org, email, password: PW, role })
    userIds.push(id)
    return { id, client: await getAuthenticatedClient({ email, password: PW }) }
  }

  async function mkSession(studentId: string, mode: 'internal_exam' | 'quick_quiz', ended = true) {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: org,
        student_id: studentId,
        mode,
        subject_id: refs.subjectId,
        config: { pass_mark: 75, question_ids: [q.mcIds[0], q.shortId] },
        total_questions: 2,
        started_at: new Date(Date.now() - 600_000).toISOString(),
        ended_at: ended ? new Date(Date.now() - 300_000).toISOString() : null,
        time_limit_seconds: ended ? null : 3600,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`mkSession: ${error?.message}`)
    return data.id as string
  }

  /** One multiple-choice answer (right) and one typed answer (wrong) in both tables. */
  async function mkAnswers(studentId: string, session: string) {
    const answers = await admin
      .from('quiz_session_answers')
      .insert([
        {
          session_id: session,
          question_id: q.mcIds[0],
          selected_option_id: 'b',
          is_correct: true,
          response_time_ms: 1000,
        },
        {
          session_id: session,
          question_id: q.shortId,
          response_text: 'roger',
          is_correct: false,
          response_time_ms: 2000,
        },
      ])
      .select('id')
    if (answers.error) throw new Error(`mkAnswers: ${answers.error.message}`)
    const responses = await admin
      .from('student_responses')
      .insert([
        {
          organization_id: org,
          student_id: studentId,
          session_id: session,
          question_id: q.mcIds[0],
          selected_option_id: 'b',
          is_correct: true,
          response_time_ms: 1000,
        },
        {
          organization_id: org,
          student_id: studentId,
          session_id: session,
          question_id: q.shortId,
          response_text: 'roger',
          is_correct: false,
          response_time_ms: 2000,
        },
      ])
      .select('id')
    if (responses.error) throw new Error(`mkResponses: ${responses.error.message}`)
    return {
      answerIds: (answers.data ?? []).map((r) => r.id as string),
      responseIds: (responses.data ?? []).map((r) => r.id as string),
    }
  }

  async function voidIt(session: string) {
    const { error } = await admin
      .from('quiz_sessions')
      .update({ voided_at: new Date().toISOString() })
      .eq('id', session)
    if (error) throw new Error(`void: ${error.message}`)
  }

  async function ids(c: Client, table: string, column = 'id'): Promise<string[]> {
    const r = await c.from(table).select(column)
    expect(r.error, `${table} read`).toBeNull()
    return ((r.data ?? []) as unknown as Row[]).map((x) => x[column] as string)
  }

  async function own(c: Client): Promise<Row[]> {
    const r = await c.rpc(OWN_FN)
    expect(r.error, OWN_FN).toBeNull()
    if (!Array.isArray(r.data)) throw new Error(`${OWN_FN}: expected array`)
    return r.data as Row[]
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `va ${suffix}`, slug: `va-${suffix}` })
    const a = await mkUser('admin')
    adminId = a.id
    adminClient = a.client
    refs = await seedReferenceData({
      admin,
      subjectCode: `VA${suffix}`,
      subjectName: `Va ${suffix}`,
      topicCode: `VA${suffix}-01`,
      topicName: `Va Topic ${suffix}`,
    })
    q = await seedTypedQuestions({ admin, orgId: org, adminId, refs })
    s = await mkUser('student')
    other = await mkUser('student')

    voided = await mkSession(s.id, 'internal_exam')
    const v = await mkAnswers(s.id, voided)
    voidedAnswerIds = v.answerIds
    voidedResponseIds = v.responseIds

    normal = await mkSession(s.id, 'quick_quiz')
    const nm = await mkAnswers(s.id, normal)
    normalAnswerId = nm.answerIds[0] as string
    normalResponseId = nm.responseIds[0] as string

    const nul = await admin
      .from('student_responses')
      .insert({
        organization_id: org,
        student_id: s.id,
        session_id: null,
        question_id: q.mcIds[1],
        selected_option_id: 'b',
        is_correct: true,
        response_time_ms: 1000,
      })
      .select('id')
      .single()
    if (nul.error || !nul.data) throw new Error(`null session response: ${nul.error?.message}`)
    nullSessionResponse = nul.data.id as string

    softDeletedVoided = await mkSession(s.id, 'internal_exam')
    softDeletedRows = await mkAnswers(s.id, softDeletedVoided)

    beforeVoid = {
      answers: (await ids(s.client, 'quiz_session_answers')).length,
      responses: (await ids(s.client, 'student_responses')).length,
    }

    await voidIt(voided)
    await voidIt(softDeletedVoided)
    const del = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', softDeletedVoided)
    if (del.error) throw new Error(`soft delete: ${del.error.message}`)
  }, 180_000)

  afterAll(async () => {
    await cleanupTestData({ admin, orgId: org, userIds })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 120_000)

  it('AC1: before the void, the student reads the rows of the attempt in both tables', () => {
    // Control: 2 rows of the exam + 2 rows of the soft-deleted exam + 2 rows of the practice
    // attempt in each table, plus 1 response without a session.
    expect(beforeVoid.answers).toBe(6)
    expect(beforeVoid.responses).toBe(7)
  })

  it('AC1: after the void, the student reads no answer row of the voided attempt', async () => {
    const answers = await ids(s.client, 'quiz_session_answers')
    for (const id of voidedAnswerIds) expect(answers).not.toContain(id)
    const adminSees = await admin.from('quiz_session_answers').select('id').eq('session_id', voided)
    expect(adminSees.data?.length).toBe(2)
  })

  it('AC1: after the void, the student reads no response row of the voided attempt', async () => {
    const responses = await ids(s.client, 'student_responses')
    for (const id of voidedResponseIds) expect(responses).not.toContain(id)
    const adminSees = await admin.from('student_responses').select('id').eq('session_id', voided)
    expect(adminSees.data?.length).toBe(2)
  })

  it('AC1: the student reads no row of a voided attempt that also has deleted_at set', async () => {
    const stored = await admin
      .from('student_responses')
      .select('id')
      .eq('session_id', softDeletedVoided)
    expect(stored.data).toHaveLength(2)
    const answers = await ids(s.client, 'quiz_session_answers')
    for (const id of softDeletedRows.answerIds) expect(answers).not.toContain(id)
    const responses = await ids(s.client, 'student_responses')
    for (const id of softDeletedRows.responseIds) expect(responses).not.toContain(id)

    // Control: deleted_at alone does not close the rows.
    const c = await mkUser('student')
    const deletedOnly = await mkSession(c.id, 'internal_exam')
    await mkAnswers(c.id, deletedOnly)
    const del = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', deletedOnly)
      .select('id')
    expect(del.data).toHaveLength(1)
    expect(await ids(c.client, 'quiz_session_answers')).toHaveLength(2)
    expect(await ids(c.client, 'student_responses')).toHaveLength(2)
  })

  it('AC2: rows of a normal finished attempt stay readable for the student', async () => {
    expect(await ids(s.client, 'quiz_session_answers')).toContain(normalAnswerId)
    expect(await ids(s.client, 'student_responses')).toContain(normalResponseId)
  })

  it('AC2: a response row without a session stays readable for the student', async () => {
    expect(await ids(s.client, 'student_responses')).toContain(nullSessionResponse)
  })

  it('AC3: the service role still reads the voided rows with is_correct', async () => {
    const a = await admin
      .from('quiz_session_answers')
      .select('is_correct')
      .eq('session_id', voided)
      .order('response_time_ms')
    expect((a.data ?? []).map((r) => r.is_correct)).toEqual([true, false])
    const r = await admin
      .from('student_responses')
      .select('is_correct')
      .eq('session_id', voided)
      .order('response_time_ms')
    expect((r.data ?? []).map((x) => x.is_correct)).toEqual([true, false])
  })

  it('AC3: an admin of the organisation still reads the voided response rows', async () => {
    const r = await adminClient.from('student_responses').select('id').eq('session_id', voided)
    expect(r.error).toBeNull()
    expect((r.data ?? []).map((x) => x.id as string).sort()).toEqual([...voidedResponseIds].sort())
  })

  it('AC4: the student gets all own rows of both tables of the voided attempt with the given answer', async () => {
    const rows = await own(s.client)
    const mine = rows.filter((r) => r.session_id === voided)
    expect(mine.length).toBe(4)
    for (const source of ['quiz_session_answers', 'student_responses']) {
      const part = mine.filter((r) => r.source === source)
      expect(part.map((r) => r.selected_option_id ?? r.response_text).sort()).toEqual([
        'b',
        'roger',
      ])
    }
    const rowIds = mine.map((r) => r.row_id as string).sort()
    expect(rowIds).toEqual([...voidedAnswerIds, ...voidedResponseIds].sort())
  })

  it('AC4: the rows of the function carry no is_correct', async () => {
    const rows = await own(s.client)
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) expect(Object.keys(r)).not.toContain('is_correct')
    expect(Object.keys(rows[0] as Row).sort()).toEqual(
      [
        'answered_at',
        'blank_index',
        'question_id',
        'response_text',
        'response_time_ms',
        'row_id',
        'selected_option_id',
        'session_id',
        'source',
      ].sort(),
    )
  })

  it('AC4: another student gets no row', async () => {
    expect(await own(other.client)).toEqual([])
  })

  it('AC4: a normal attempt gives no row', async () => {
    const rows = await own(s.client)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((r) => r.session_id === normal)).toEqual([])
    expect(rows.filter((r) => r.row_id === nullSessionResponse)).toEqual([])
  })

  it('AC4: an attempt with deleted_at set gives no row', async () => {
    const rows = await own(s.client)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((r) => r.session_id === softDeletedVoided)).toEqual([])
  })

  it('AC5: the function refuses a visitor', async () => {
    const r = await getAnonClient().rpc(OWN_FN)
    expect(r.error?.code).toBe('42501')
    expect(r.data).toBeNull()
  })

  it('AC5: the function refuses a deactivated student, and that student reads no answer row', async () => {
    const d = await mkUser('student')
    const session = await mkSession(d.id, 'internal_exam')
    await mkAnswers(d.id, session)
    await voidIt(session)
    const practice = await mkSession(d.id, 'quick_quiz')
    await mkAnswers(d.id, practice)
    expect((await ids(d.client, 'quiz_session_answers')).length).toBe(2)
    expect((await asPerson(d.id).rows('SELECT id FROM quiz_session_answers')).data).toHaveLength(2)
    expect((await own(d.client)).length).toBe(4)

    const off = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', d.id)
    expect(off.error).toBeNull()

    const gone = asPerson(d.id)
    const r = await gone.rpc(OWN_FN)
    expect(r.error?.message).toBe('user not found or inactive')
    expect((await gone.rows('SELECT id FROM quiz_session_answers')).data).toEqual([])
    expect((await gone.rows('SELECT id FROM student_responses')).data).toEqual([])
  })

  it('AC5: the function refuses a student with a live internal exam', async () => {
    const l = await mkUser('student')
    const session = await mkSession(l.id, 'internal_exam')
    await mkAnswers(l.id, session)
    await voidIt(session)
    expect((await own(l.client)).length).toBe(4)

    await mkSession(l.id, 'internal_exam', false)

    const r = await l.client.rpc(OWN_FN)
    expect(r.error?.message).toBe('live_exam_in_progress')
  })

  it('AC6: the counted responses of the student leave out the voided attempt and keep the rest', async () => {
    const counted = await ids(s.client, 'counted_student_responses')
    for (const id of voidedResponseIds) expect(counted).not.toContain(id)
    expect(counted).toContain(normalResponseId)
    expect(counted).toContain(nullSessionResponse)
    const adminCounted = await admin
      .from('counted_student_responses')
      .select('id')
      .eq('student_id', s.id)
    expect((adminCounted.data ?? []).length).toBe(counted.length)
  })
})
