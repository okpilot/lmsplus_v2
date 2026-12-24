import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { DEVICE, type FinishResult, RIGHT } from './finish-fixture'
import { fixtureSuffix } from './fixture-suffix'
import { seedTypedQuestions, type TypedQuestionIds } from './quiz-progress-questions'
import { seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

const admin = getAdminClient()
const PW = 'test-pass-123'
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Res = { data: unknown; error: { message: string } | null }
type Attempt = { studentId: string; client: Client; session: string }

const REFUSAL = 'Session not found, not owned, or not completed'
const REPORT_FNS = [
  'get_report_correct_options',
  'get_report_answer_keys',
  'get_report_explanations',
] as const

const list = (r: Res, label: string): unknown[] => {
  expect(r.error, label).toBeNull()
  if (!Array.isArray(r.data)) throw new Error(`${label}: expected array`)
  return r.data
}
const idOf = (r: Res, label: string): string => {
  expect(r.error, label).toBeNull()
  const d = r.data as { id?: unknown } | null
  if (!d || typeof d.id !== 'string') throw new Error(`${label}: expected id`)
  return d.id
}

/** A voided FINISHED internal-exam attempt gives no answer keys (R-ASSESS-04, R-ASSESS-08, R-ASSESS-13). */
describe('voided finished attempt: report keys and finish result', () => {
  const suffix = fixtureSuffix()
  let org = ''
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let q: TypedQuestionIds
  let adminId = ''
  let instructorId = ''
  let adminClient: Client
  let other: Client
  const userIds: string[] = []
  let n = 0
  let voided: Attempt
  let control: Attempt
  let voidedStudentPractice = ''
  let voidedFinishBefore: FinishResult
  let voidedOverdueBefore: unknown

  async function mkUser(role: 'admin' | 'instructor' | 'student') {
    const email = `vk-${role}${++n}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: org, email, password: PW, role })
    userIds.push(id)
    return { id, client: await getAuthenticatedClient({ email, password: PW }) }
  }

  const finish = async (c: Client, session: string): Promise<FinishResult> => {
    const r = await c.rpc('finish_quiz_session', { p_session_id: session, p_device_id: DEVICE })
    expect(r.error, 'finish').toBeNull()
    return r.data as unknown as FinishResult
  }

  const completeOverdue = async (c: Client, session: string): Promise<unknown> => {
    const r = await c.rpc('complete_overdue_exam_session', { p_session_id: session })
    expect(r.error, 'complete overdue').toBeNull()
    return r.data
  }

  /** Running internal-exam attempt: one multiple-choice and one typed item, both answered. */
  async function runningExam(): Promise<Attempt & { codeId: string }> {
    const s = await mkUser('student')
    const day = new Date()
    day.setUTCHours(23, 0, 0, 0)
    const sitting = idOf(
      await admin
        .from('exam_sittings')
        .insert({
          organization_id: org,
          scheduled_at: day.toISOString(),
          mode: 'remote',
          invigilator_id: instructorId,
          created_by: adminId,
          started_at: new Date(Date.now() - 5000).toISOString(),
          started_by: adminId,
        })
        .select('id')
        .single(),
      'sitting',
    )
    expect(
      (
        await admin
          .from('exam_sitting_candidates')
          .insert({ organization_id: org, sitting_id: sitting, user_id: s.id })
      ).error,
    ).toBeNull()
    const entry = idOf(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: org,
          sitting_id: sitting,
          user_id: s.id,
          subject_id: refs.subjectId,
        })
        .select('id')
        .single(),
      'entry',
    )
    const qids = [q.mcIds[0], q.mcIds[1], q.shortId]
    const session = idOf(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: org,
          student_id: s.id,
          mode: 'internal_exam',
          subject_id: refs.subjectId,
          config: { pass_mark: 75, question_ids: qids },
          total_questions: qids.length,
          started_at: new Date(Date.now() - 600_000).toISOString(),
        })
        .select('id')
        .single(),
      'session',
    )
    const answers = [RIGHT.mc, RIGHT.mc, RIGHT.short]
    for (const [i, qid] of qids.entries()) {
      const r = await s.client.rpc('save_quiz_answer', {
        p_session_id: session,
        p_question_id: qid as string,
        p_answer: answers[i] as never,
        p_time_spent_ms: 1000,
        p_device_id: DEVICE,
      })
      expect(r.error, 'save answer').toBeNull()
    }
    const codeId = idOf(
      await admin
        .from('internal_exam_codes')
        .insert({
          code: `VK${suffix}${++n}`,
          subject_id: refs.subjectId,
          student_id: s.id,
          issued_by: adminId,
          organization_id: org,
          sitting_entry_id: entry,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
          consumed_at: new Date().toISOString(),
          consumed_session_id: session,
        })
        .select('id')
        .single(),
      'code',
    )
    return { studentId: s.id, client: s.client, session, codeId }
  }

  /** The same attempt, finished by its student. */
  async function finishedExam(): Promise<Attempt> {
    const a = await runningExam()
    await finish(a.client, a.session)
    return a
  }

  /** Finished practice attempt of an existing student (never voidable). */
  async function finishedPractice(a: Attempt): Promise<string> {
    const qids = [q.mcIds[2], q.mcIds[3], q.shortId]
    const session = idOf(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: org,
          student_id: a.studentId,
          mode: 'quick_quiz',
          subject_id: refs.subjectId,
          config: { question_ids: qids },
          total_questions: qids.length,
          started_at: new Date(Date.now() - 900_000).toISOString(),
        })
        .select('id')
        .single(),
      'practice session',
    )
    const answers = [RIGHT.mc, RIGHT.mc, RIGHT.short]
    for (const [i, qid] of qids.entries()) {
      const r = await a.client.rpc('save_quiz_answer', {
        p_session_id: session,
        p_question_id: qid as string,
        p_answer: answers[i] as never,
        p_time_spent_ms: 1000,
        p_device_id: DEVICE,
      })
      expect(r.error, 'practice answer').toBeNull()
    }
    await finish(a.client, session)
    return session
  }

  const keyCalls = (c: Client, session: string) => ({
    get_report_correct_options: () =>
      c.rpc('get_report_correct_options', { p_session_id: session }),
    get_report_answer_keys: () => c.rpc('get_report_answer_keys', { p_session_id: session }),
    get_report_explanations: () => c.rpc('get_report_explanations', { p_session_id: session }),
  })

  const voidIt = async (session: string) => {
    const r = await adminClient.rpc('end_finished_attempt_misconduct', {
      p_session_id: session,
      p_text: 'Copied notes',
    })
    expect(r.error, 'void').toBeNull()
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `vk ${suffix}`, slug: `vk-${suffix}` })
    const a = await mkUser('admin')
    adminId = a.id
    adminClient = a.client
    instructorId = (await mkUser('instructor')).id
    other = (await mkUser('student')).client
    refs = await seedReferenceData({
      admin,
      subjectCode: `VK${suffix}`,
      subjectName: `Vk ${suffix}`,
      topicCode: `VK${suffix}-01`,
      topicName: `Vk Topic ${suffix}`,
    })
    q = await seedTypedQuestions({ admin, orgId: org, adminId, refs })
    voided = await finishedExam()
    voidedFinishBefore = await finish(voided.client, voided.session)
    voidedOverdueBefore = await completeOverdue(voided.client, voided.session)
    control = await finishedExam()
    voidedStudentPractice = await finishedPractice(voided)
    await voidIt(voided.session)
  }, 180_000)

  afterAll(async () => {
    await cleanupTestData({ admin, orgId: org, userIds })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 120_000)

  it('AC1: before the void, each of the four functions gives the owner at least one key row', async () => {
    const a = await finishedExam()
    for (const [name, call] of Object.entries(keyCalls(a.client, a.session))) {
      expect(list(await call(), name).length, name).toBeGreaterThan(0)
    }
    const f = await finish(a.client, a.session)
    expect(f.results.length).toBeGreaterThan(0)
  })

  it('AC2: after the void, correct options of the attempt give no error and no rows', async () => {
    const r = await keyCalls(voided.client, voided.session).get_report_correct_options()
    expect(list(r, 'correct options')).toEqual([])
  })

  it('AC3: after the void, answer keys of the attempt give no error and no rows', async () => {
    const r = await keyCalls(voided.client, voided.session).get_report_answer_keys()
    expect(list(r, 'answer keys')).toEqual([])
  })

  it('AC4: after the void, explanations of the attempt give no error and no rows', async () => {
    const r = await keyCalls(voided.client, voided.session).get_report_explanations()
    expect(list(r, 'explanations')).toEqual([])
  })

  it('AC5: after the void, finishing again gives an empty result list, no score, no pass flag, no correct answers and the same other counts', async () => {
    expect(voidedFinishBefore.results.length).toBeGreaterThan(0)
    const f = await finish(voided.client, voided.session)
    expect(f.results).toEqual([])
    expect(f.score_percentage).toBeNull()
    expect(f.passed).toBeNull()
    expect(f.total_questions).toBe(3)
    expect(f.answered_count).toBe(voidedFinishBefore.answered_count)
    expect(f.correct_count).toBe(0)
  })

  it('Control: finishing a second time an ended attempt that is not voided still gives a numeric score', async () => {
    const f = await finish(control.client, control.session)
    expect(f.score_percentage).not.toBeNull()
    expect(Number.isFinite(Number(f.score_percentage))).toBe(true)
  })

  it('AC6: while one exam attempt is voided, its student still gets the keys of a practice attempt, and another student still gets the keys of an own exam attempt', async () => {
    for (const [name, call] of Object.entries(keyCalls(voided.client, voidedStudentPractice))) {
      expect(list(await call(), `${name} practice`).length, name).toBeGreaterThan(0)
    }
    expect((await finish(voided.client, voidedStudentPractice)).results.length).toBeGreaterThan(0)
    for (const [name, call] of Object.entries(keyCalls(control.client, control.session))) {
      expect(list(await call(), `${name} control`).length, name).toBeGreaterThan(0)
    }
    expect((await finish(control.client, control.session)).results.length).toBeGreaterThan(0)
  })

  it('AC7: after the void, an admin of the organisation still gets the key rows', async () => {
    const mc = await adminClient.rpc('get_admin_report_correct_options', {
      p_session_id: voided.session,
    })
    expect(list(mc, 'admin correct options').length).toBeGreaterThan(0)
    const keys = await adminClient.rpc('get_admin_report_answer_keys', {
      p_session_id: voided.session,
    })
    expect(list(keys, 'admin answer keys').length).toBeGreaterThan(0)
  })

  it('AC8: after the void, another student is refused by the report functions and by finish', async () => {
    for (const fn of REPORT_FNS) {
      const r = await other.rpc(fn, { p_session_id: voided.session })
      expect(r.error?.message, fn).toBe(REFUSAL)
    }
    const f = await other.rpc('finish_quiz_session', {
      p_session_id: voided.session,
      p_device_id: DEVICE,
    })
    expect(f.error?.message).toBe('session_not_found')
  })

  describe('completing an ended attempt as overdue (complete_overdue_exam_session)', () => {
    const sessionRow = async (session: string) => {
      const r = await admin.from('quiz_sessions').select('*').eq('id', session).single()
      expect(r.error, 'session row').toBeNull()
      if (!r.data) throw new Error('session row: expected a row')
      return r.data
    }

    /** Attempt that staff void while it runs: it never gets a grade. */
    async function voidedWhileRunning(): Promise<Attempt> {
      const a = await runningExam()
      const r = await adminClient.rpc('void_internal_exam_code', {
        p_code_id: a.codeId,
        p_reason: 'misconduct',
      })
      expect(r.error, 'void running').toBeNull()
      const row = await sessionRow(a.session)
      expect(row.voided_at).not.toBeNull()
      expect(row.ended_at).not.toBeNull()
      expect(row.score_percentage).toBeNull()
      return a
    }

    /** What a call could write: the attempt, the events of the organisation, the answer records. */
    async function footprint(a: Attempt) {
      const events = await admin
        .from('audit_events')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', org)
      expect(events.error, 'events').toBeNull()
      const responses = await admin
        .from('student_responses')
        .select('id', { count: 'exact', head: true })
        .eq('student_id', a.studentId)
      expect(responses.error, 'responses').toBeNull()
      const answers = await admin
        .from('quiz_session_answers')
        .select('id', { count: 'exact', head: true })
        .eq('session_id', a.session)
      expect(answers.error, 'answers').toBeNull()
      return {
        session: await sessionRow(a.session),
        events: events.count,
        responses: responses.count,
        answers: answers.count,
      }
    }

    it('gives no score and no pass result for an attempt that had score 100 before it was voided', async () => {
      expect(voidedOverdueBefore).toMatchObject({
        score_percentage: 100,
        passed: true,
        total_questions: 3,
      })
      expect(await completeOverdue(voided.client, voided.session)).toMatchObject({
        score_percentage: null,
        passed: null,
        total_questions: 3,
      })
    })

    it('gives no score and no pass result for an attempt that was voided while it ran', async () => {
      const a = await voidedWhileRunning()
      expect(await completeOverdue(a.client, a.session)).toMatchObject({
        score_percentage: null,
        passed: null,
        total_questions: 3,
      })
    })

    it('keeps the score and pass result of an ended attempt that is not voided', async () => {
      expect(await completeOverdue(control.client, control.session)).toMatchObject({
        score_percentage: 100,
        passed: true,
        total_questions: 3,
      })
    })

    it('gives score 0 and not passed for an ended attempt that is not voided and has no score', async () => {
      const s = await mkUser('student')
      const session = idOf(
        await admin
          .from('quiz_sessions')
          .insert({
            organization_id: org,
            student_id: s.id,
            mode: 'mock_exam',
            subject_id: refs.subjectId,
            config: { pass_mark: 75, question_ids: [q.mcIds[0]] },
            total_questions: 1,
            started_at: new Date(Date.now() - 600_000).toISOString(),
            ended_at: new Date().toISOString(),
          })
          .select('id')
          .single(),
        'ended session without score',
      )
      const row = await sessionRow(session)
      expect(row.score_percentage).toBeNull()
      expect(row.passed).toBeNull()
      expect(row.voided_at).toBeNull()
      expect(await completeOverdue(s.client, session)).toMatchObject({
        score_percentage: 0,
        passed: false,
        total_questions: 1,
      })
    })

    it('changes no row and writes no event when the attempt is voided', async () => {
      const finishedThenVoided = await finishedExam()
      await voidIt(finishedThenVoided.session)
      for (const a of [finishedThenVoided, await voidedWhileRunning()]) {
        const before = await footprint(a)
        expect(before.events).toBeGreaterThan(0)
        await completeOverdue(a.client, a.session)
        expect(await footprint(a)).toEqual(before)
      }
    })
  })
})
