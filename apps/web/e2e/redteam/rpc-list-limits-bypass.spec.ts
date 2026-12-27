/**
 * Red Team Spec: direct calls that try to pass the list and size limits (Vectors TY, TZ, #2297).
 *
 * TY (input-injection): a student sends a list as rows of a table ([[a, b], [c, d]]). Such a list has
 * few rows and many items, so a limit that counts rows does not stop it.
 * Expected: 502 items in 251 rows give no question and start no session. CONTROL: the same form with
 * 500 items in 250 rows gives the question.
 *
 * TZ (answer-oracle): a student sends the right answer with so many spaces that it is over the size
 * limit. The grading ignores spaces, so the answer is right if it reaches the grading.
 * Expected: the refusal `invalid_answer`, no answer key in the reply and no saved progress.
 * CONTROL: the same answer with few spaces is graded as right and gives the key.
 * Two limits refuse this answer: one before the grading and one when the progress is saved.
 * `list-limits.integration.test.ts` proves the limit before the grading.
 *
 * Hermetic: questions are setupEoFixtures rows, soft-deleted in afterAll; sessions are soft-deleted
 * in afterEach.
 */

import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { cleanupEoFixtures, type EoFixtures, setupEoFixtures } from './helpers/start-quiz-fixtures'

const TAG = 'rpc-list-limits-bypass'
const RIGHT_ANSWER = 'cleared to land'

/** `rows` rows of two ids; `real` is the last item and the other ids match nothing. */
const pairs = (rows: number, real: string): string[][] =>
  Array.from({ length: rows }, (_, i) => [randomUUID(), i === rows - 1 ? real : randomUUID()])

test.describe('Red Team: list and size limits of quiz functions (TY, TZ)', () => {
  let fx: EoFixtures
  let subjectId: string
  let topicId: string

  test.beforeAll(async () => {
    fx = await setupEoFixtures()
    const { data, error } = await fx.admin
      .from('questions')
      .select('subject_id, topic_id')
      .eq('id', fx.egMcActiveId)
      .single()
    if (error) throw new Error(`question lookup: ${error.message}`)
    subjectId = data.subject_id
    topicId = data.topic_id
    await clearOpenSessions(fx.admin, fx.victimUserId, TAG)
  })

  test.afterEach(async () => {
    await clearOpenSessions(fx.admin, fx.victimUserId, TAG)
  })

  test.afterAll(async () => {
    if (fx) await cleanupEoFixtures(fx.admin, fx.createdQuestionIds)
  })

  async function openSessions(): Promise<number> {
    const { count, error } = await fx.admin
      .from('quiz_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', fx.victimUserId)
      .is('ended_at', null)
      .is('deleted_at', null)
    if (error || count === null) throw new Error(`openSessions: ${error?.message}`)
    return count
  }

  test('TY: question ids in rows of two do not pass the limit of get_quiz_questions', async () => {
    const read = (rows: number) =>
      fx.studentClient.rpc('get_quiz_questions', { p_question_ids: pairs(rows, fx.egMcActiveId) })

    const control = await read(250)
    expect(control.error).toBeNull()
    expect(control.data).toHaveLength(1)
    expect(control.data?.[0]).toMatchObject({ id: fx.egMcActiveId })

    const { data, error } = await read(251)
    expect(error?.message).toBe('too_many_questions')
    expect(data).toBeNull()
  })

  for (const [fn, key] of [
    ['start_practice_quiz', 'question_ids'],
    ['start_discovery', 'questions'],
  ] as const) {
    test(`TY: topic ids in rows of two do not pass the limit of ${fn}`, async () => {
      const start = (rows: number) =>
        fx.studentClient.rpc(fn, {
          p_subject_id: subjectId,
          p_topic_ids: pairs(rows, topicId),
          p_subtopic_ids: null,
          p_count: 1,
          p_filters: [],
        })

      const refused = await start(251)
      expect(refused.error).toBeNull()
      expect(refused.data).toMatchObject({ session_id: null, [key]: [] })
      expect(await openSessions()).toBe(0)

      const control = await start(250)
      expect(control.error).toBeNull()
      expect(control.data?.[key]).toHaveLength(1)
      expect(await openSessions()).toBe(1)
    })
  }

  test('TZ: a right answer over the size limit gives no grade and no key', async () => {
    const started = await fx.studentClient.rpc('start_quiz_session', {
      p_mode: 'quick_quiz',
      p_subject_id: subjectId,
      p_topic_id: null,
      p_question_ids: [fx.egShortAnswerId],
    })
    expect(started.error).toBeNull()
    const check = (spaces: number) =>
      fx.studentClient.rpc('check_non_mc_answer', {
        p_question_id: fx.egShortAnswerId,
        p_session_id: started.data,
        p_response_text: `${RIGHT_ANSWER}${' '.repeat(spaces)}`,
      })
    const progress = async () => {
      const { data, error } = await fx.admin
        .from('quiz_session_progress')
        .select('question_id')
        .eq('session_id', started.data)
      if (error) throw new Error(`progress: ${error.message}`)
      return data
    }

    const refused = await check(140_000)
    expect(refused.data).toBeNull()
    expect(refused.error?.message).toBe('invalid_answer')
    expect(JSON.stringify(refused.error)).not.toContain(RIGHT_ANSWER)
    expect(await progress()).toEqual([])

    const control = await check(100)
    expect(control.error).toBeNull()
    expect(control.data).toMatchObject({ is_correct: true, correct_answer: RIGHT_ANSWER })
    expect(await progress()).toEqual([{ question_id: fx.egShortAnswerId }])
  })
})
