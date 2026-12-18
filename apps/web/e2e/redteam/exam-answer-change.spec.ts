/**
 * Red Team Spec: changing a stored exam answer (#539) — Vectors RN, RO, RP, RQ
 *
 * Surface: save_quiz_answer overwrites quiz_session_progress per question; finish_quiz_session grades it.
 *
 * RN (answer-oracle): cycle every option of an exam question and look for a correctness signal.
 * RO (race): finish, read the key from the result, then change the answer and finish again.
 * RP (race): change a stored wrong answer to the key after the deadline grace.
 * RQ (race): change an answer while finish_quiz_session runs.
 *
 * Each vector runs on both save_quiz_answer branches: p_seq NULL and p_seq with a device (the app's
 * saveQuizAnswer always sends a sequence, mig 20261217000100).
 *
 * Status: Expected to PASS. Each test carries a control arm proving that an allowed change lands.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_ANSWER_CHANGE_MARKER } from './helpers/seed-markers'
import { seedRedTeamUsers, VICTIM_EMAIL, VICTIM_PASSWORD } from './helpers/seed-users'

type Question = { id: string; key: string; wrong: string; optionIds: string[] }

const DEVICE = '00000000-0000-4000-8000-000000000539'
const BRANCHES = ['p_seq NULL', 'p_seq sequenced'] as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

const asRecord = (v: unknown): Record<string, unknown> => {
  if (!isRecord(v)) throw new Error('expected an object')
  return v
}

const toQuestion = (row: unknown): Question => {
  const { id, correct_option_id: key, options } = asRecord(row)
  if (typeof id !== 'string' || typeof key !== 'string' || !Array.isArray(options))
    throw new Error('question: bad shape')
  const optionIds = options.map((o) => String(asRecord(o).id))
  const wrong = optionIds.find((o) => o !== key)
  if (!wrong || !optionIds.includes(key)) throw new Error('question: no wrong option or no key')
  return { id, key, wrong, optionIds }
}

test.describe('Red Team: exam answer change (Vectors RN, RO, RP, RQ)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let student: Awaited<ReturnType<typeof createAuthenticatedClient>>
  let orgId: string
  let studentId: string
  let q1: Question
  let q2: Question

  const seedExam = async (
    mode: 'mock_exam' | 'internal_exam',
    opts: { timeLimit?: number; startedAt?: string } = {},
  ) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode,
        total_questions: 2,
        time_limit_seconds: opts.timeLimit ?? 3600,
        ...(opts.startedAt ? { started_at: opts.startedAt } : {}),
        config: { question_ids: [q1.id, q2.id], e2e_marker: E2E_REDTEAM_ANSWER_CHANGE_MARKER },
      })
      .select('id')
      .single()
    if (error || !isRecord(data) || typeof data.id !== 'string')
      throw new Error(`seedExam(${mode}): ${error?.message ?? 'bad shape'}`)
    return data.id
  }

  let seq = 0

  const finish = (sessionId: string) =>
    student.rpc('finish_quiz_session', { p_session_id: sessionId, p_device_id: null })

  const storedOption = async (sessionId: string, q: Question) => {
    const { data, error } = await admin
      .from('quiz_session_progress')
      .select('answer')
      .eq('session_id', sessionId)
      .eq('question_id', q.id)
    if (error) throw new Error(`storedOption: ${error.message}`)
    expect(data).toHaveLength(1)
    return asRecord(data?.[0]?.answer).selected_option_id
  }

  const gradedRows = async (table: 'quiz_session_answers' | 'student_responses', id: string) => {
    const { data, error } = await admin
      .from(table)
      .select('question_id, selected_option_id, is_correct')
      .eq('session_id', id)
      .order('question_id')
    if (error) throw new Error(`gradedRows(${table}): ${error.message}`)
    return data ?? []
  }

  const readResult = async (sessionId: string) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('ended_at, correct_count, score_percentage, passed')
      .eq('id', sessionId)
      .single()
    if (error || !data) throw new Error(`readResult: ${error?.message}`)
    return data
  }

  const graded = (q: Question, option: string) => ({
    question_id: q.id,
    selected_option_id: option,
    is_correct: option === q.key,
  })

  const byId = (rows: ReturnType<typeof graded>[]) =>
    rows.sort((a, b) => a.question_id.localeCompare(b.question_id))

  test.beforeAll(async () => {
    admin = getAdminClient()
    const seed = await seedRedTeamUsers()
    orgId = seed.orgId
    studentId = seed.victimUserId
    student = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)
    const { data, error } = await admin
      .from('questions')
      .select('id, correct_option_id, options')
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .not('correct_option_id', 'is', null)
      .order('id')
      .limit(2)
    if (error) throw new Error(`beforeAll questions: ${error.message}`)
    if (!Array.isArray(data) || data.length < 2) throw new Error('need 2 active MC questions')
    q1 = toQuestion(data[0])
    q2 = toQuestion(data[1])
  })

  test.beforeEach(async () => {
    await clearOpenSessions(admin, studentId, 'exam-answer-change')
    seq = 0
  })

  test.afterEach(async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('config->>e2e_marker', E2E_REDTEAM_ANSWER_CHANGE_MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`afterEach: ${error.message}`)
    if ((data?.length ?? 0) > 0) console.info(`[exam-answer-change] soft-deleted ${data?.length}`)
  })

  for (const branch of BRANCHES) {
    const sequenced = branch === 'p_seq sequenced'
    const save = (sessionId: string, q: Question, option: string) => {
      seq += 1
      return student.rpc('save_quiz_answer', {
        p_session_id: sessionId,
        p_question_id: q.id,
        p_answer: { selected_option_id: option },
        p_time_spent_ms: 1000,
        p_device_id: sequenced ? DEVICE : null,
        p_seq: sequenced ? seq : null,
      })
    }

    for (const mode of ['mock_exam', 'internal_exam'] as const) {
      test(`[${branch}] RN: cycling every option in ${mode} gives no correctness signal and grades only the last answer`, async () => {
        const sessionId = await seedExam(mode)
        expect(q1.optionIds.length).toBeGreaterThan(1)

        // The response and the student's own progress read are the same for the key and a wrong option.
        for (const option of [...q1.optionIds, q1.key, q1.wrong]) {
          const { data, error, status } = await save(sessionId, q1, option)
          expect({ data, error, status }).toEqual({ data: 'applied', error: null, status: 200 })
          // Control: each change lands.
          expect(await storedOption(sessionId, q1)).toBe(option)
          const read = await student.rpc('get_quiz_progress', { p_session_id: sessionId })
          expect(read.error).toBeNull()
          expect(asRecord(read.data).answers).toEqual([
            {
              question_id: q1.id,
              answer: { selected_option_id: option },
              time_spent_ms: 1000,
              answered_at: expect.any(String),
            },
          ])
        }
        for (const option of [q2.wrong, q2.key])
          expect(await save(sessionId, q2, option)).toMatchObject({ data: 'applied', error: null })
        expect(await gradedRows('quiz_session_answers', sessionId)).toEqual([])

        const done = await finish(sessionId)
        expect(done.error).toBeNull()
        expect(asRecord(done.data)).toMatchObject({
          total_questions: 2,
          answered_count: 2,
          correct_count: 1,
          score_percentage: 50,
        })
        const expected = byId([graded(q1, q1.wrong), graded(q2, q2.key)])
        expect(await gradedRows('quiz_session_answers', sessionId)).toEqual(expected)
        expect(await gradedRows('student_responses', sessionId)).toEqual(expected)
      })

      test(`[${branch}] RO: after ${mode} is finished the revealed key cannot replace the graded answer`, async () => {
        const sessionId = await seedExam(mode)
        // Control: a change on the open session lands.
        expect(await save(sessionId, q1, q1.key)).toMatchObject({ data: 'applied', error: null })
        expect(await save(sessionId, q1, q1.wrong)).toMatchObject({ data: 'applied', error: null })
        expect(await storedOption(sessionId, q1)).toBe(q1.wrong)

        const first = await finish(sessionId)
        expect(first.error).toBeNull()
        const firstData = asRecord(first.data)
        // The finish result carries the key the attacker uses next.
        expect(firstData).toMatchObject({
          answered_count: 1,
          correct_count: 0,
          score_percentage: 0,
          results: [{ question_id: q1.id, is_correct: false, correct_option_id: q1.key }],
        })
        const before = await readResult(sessionId)
        expect(before.ended_at).not.toBeNull()

        expect((await save(sessionId, q1, q1.key)).error?.message).toBe('session_ended')
        expect((await save(sessionId, q2, q2.key)).error?.message).toBe('session_ended')
        const again = await finish(sessionId)
        expect(again.error).toBeNull()
        expect(again.data).toEqual(firstData)
        const overdue = await student.rpc('complete_overdue_exam_session', {
          p_session_id: sessionId,
        })
        expect(overdue.error).toBeNull()
        expect(asRecord(overdue.data)).toMatchObject({ score_percentage: 0, answered_count: 1 })

        expect(await storedOption(sessionId, q1)).toBe(q1.wrong)
        expect(await gradedRows('quiz_session_answers', sessionId)).toEqual([graded(q1, q1.wrong)])
        expect(await gradedRows('student_responses', sessionId)).toEqual([graded(q1, q1.wrong)])
        expect(await readResult(sessionId)).toEqual(before)
      })
    }

    test(`[${branch}] RP: a change sent after the deadline grace is refused and the stored answer is graded`, async () => {
      // Deadline + 30 s grace = started_at + 31 s; started 21 s ago leaves ~10 s for the control arm.
      const startedAt = new Date(Date.now() - 21_000).toISOString()
      const sessionId = await seedExam('mock_exam', { timeLimit: 1, startedAt })
      // Control: a change inside the grace lands.
      expect(await save(sessionId, q1, q1.key)).toMatchObject({ data: 'applied', error: null })
      expect(await save(sessionId, q1, q1.wrong)).toMatchObject({ data: 'applied', error: null })
      expect(await storedOption(sessionId, q1)).toBe(q1.wrong)

      await new Promise((resolve) => setTimeout(resolve, 12_000))

      expect((await save(sessionId, q1, q1.key)).error?.message).toBe('session_expired')
      expect(await storedOption(sessionId, q1)).toBe(q1.wrong)
      const done = await finish(sessionId)
      expect(done.error).toBeNull()
      expect(asRecord(done.data)).toMatchObject({
        expired: true,
        answered_count: 1,
        correct_count: 0,
        score_percentage: 0,
      })
      expect(await gradedRows('quiz_session_answers', sessionId)).toEqual([graded(q1, q1.wrong)])
    })

    test(`[${branch}] RQ: changes racing finish grade the answer that is stored, once`, async () => {
      for (let round = 0; round < 5; round++) {
        const sessionId = await seedExam('mock_exam')
        // Control: a change before the race lands.
        for (const option of [q1.key, q1.wrong])
          expect(await save(sessionId, q1, option)).toMatchObject({ data: 'applied', error: null })
        expect(await storedOption(sessionId, q1)).toBe(q1.wrong)

        // Two changes are sent before the finish and two after it.
        const early = [q1.wrong, q1.key].map((option) => save(sessionId, q1, option).then((r) => r))
        const finishing = finish(sessionId).then((r) => r)
        const late = [q1.wrong, q1.key].map((option) => save(sessionId, q1, option).then((r) => r))
        const [done, saves] = await Promise.all([finishing, Promise.all([...early, ...late])])
        expect(done.error).toBeNull()
        for (const s of saves) {
          expect([undefined, 'session_ended']).toContain(s.error?.message)
          if (!s.error) expect(['applied', 'stale']).toContain(s.data)
        }

        const stored = await storedOption(sessionId, q1)
        expect([q1.key, q1.wrong]).toContain(stored)
        const expected = [graded(q1, String(stored))]
        expect(await gradedRows('quiz_session_answers', sessionId)).toEqual(expected)
        expect(await gradedRows('student_responses', sessionId)).toEqual(expected)
        expect(asRecord(done.data).correct_count).toBe(stored === q1.key ? 1 : 0)
      }
    })
  }
})
