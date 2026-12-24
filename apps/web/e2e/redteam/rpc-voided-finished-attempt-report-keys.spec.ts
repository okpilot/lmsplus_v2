/**
 * Red Team Vector SP: report functions and finish on a finished attempt voided as misconduct.
 *
 * Attack: the owner calls get_report_correct_options, get_report_answer_keys,
 * get_report_explanations and finish_quiz_session over PostgREST after the admin voids the
 * finished internal-exam attempt with end_finished_attempt_misconduct.
 * Expected: no error, no key rows, `results: []`.
 * CONTROL: before the void the same calls give the MC key, the short_answer key, both
 * explanations and two results. Only the void changes between the two reads.
 */

import { expect, test } from '@playwright/test'
import {
  cleanupVoidedAttemptFixture,
  finishedAttemptWithAnswers,
  SA_CANONICAL,
  setupVoidedAttemptFixture,
  type VoidedAttemptFixture,
  voidForMisconduct,
} from './helpers/voided-finished-attempt'

test.describe('Red Team: report keys of a finished attempt voided as misconduct (Vector SP)', () => {
  test.setTimeout(180_000)
  let f: VoidedAttemptFixture

  test.beforeAll(async () => {
    f = await setupVoidedAttemptFixture('redteam-sl-voided-keys')
  })

  test.afterEach(async () => {
    await cleanupVoidedAttemptFixture(f)
  })

  test('SP: after the misconduct void the owner gets no keys, explanations or results', async () => {
    const { sessionId, mc, sa } = await finishedAttemptWithAnswers(f)
    const read = async () => ({
      correct: await f.stu.rpc('get_report_correct_options', { p_session_id: sessionId }),
      keys: await f.stu.rpc('get_report_answer_keys', { p_session_id: sessionId }),
      expl: await f.stu.rpc('get_report_explanations', { p_session_id: sessionId }),
      finish: await f.stu.rpc('finish_quiz_session', {
        p_session_id: sessionId,
        p_device_id: null,
      }),
    })

    // CONTROL: before the void every path gives the keys.
    const pre = await read()
    expect(pre.correct.error).toBeNull()
    expect(pre.correct.data).toContainEqual({
      question_id: mc.id,
      correct_option_id: mc.correct_option_id,
    })
    expect(pre.keys.error).toBeNull()
    expect(pre.keys.data).toContainEqual(
      expect.objectContaining({ question_id: sa.id, answer_key: SA_CANONICAL }),
    )
    expect(pre.expl.error).toBeNull()
    expect(pre.expl.data).toHaveLength(2)
    expect(pre.finish.error).toBeNull()
    expect(pre.finish.data.results).toHaveLength(2)

    await voidForMisconduct(f, sessionId)

    const post = await read()
    expect(post.correct.error).toBeNull()
    expect(post.correct.data).toEqual([])
    expect(post.keys.error).toBeNull()
    expect(post.keys.data).toEqual([])
    expect(post.expl.error).toBeNull()
    expect(post.expl.data).toEqual([])
    expect(post.finish.error).toBeNull()
    expect(post.finish.data.results).toEqual([])
    expect(post.finish.data.score_percentage).toBeNull()
    expect(post.finish.data.passed).toBeNull()
  })
})
