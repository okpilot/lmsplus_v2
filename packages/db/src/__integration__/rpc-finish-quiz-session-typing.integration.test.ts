import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { finishSeedSession, insertExtraQuestion, saveAnswers } from './finish-fixture'
import { answerRows } from './finish-readers'
import { insertSession, type ProgressFixture, setupProgressFixture } from './quiz-progress-fixture'

describe('RPC: finish_quiz_session — typing tolerance in the VFR RT exam', () => {
  let f: ProgressFixture
  let frequencyId: string

  beforeAll(async () => {
    f = await setupProgressFixture('finisht')
    frequencyId = await insertExtraQuestion(f, {
      question_type: 'short_answer',
      question_text: 'Which frequency?',
      canonical_answer: '125.50',
      accepted_synonyms: [],
    })
  })
  afterAll(async () => {
    await f.teardown()
  })

  it('a finished VFR RT exam forgives a typing slip but not a wrong digit', async () => {
    const sessionId = await insertSession({
      f,
      mode: 'vfr_rt_exam',
      questionIds: [f.shortId, frequencyId, f.dialogId],
      timeLimitSeconds: 1800,
    })
    // The right answers are wilco, 125.50 and cleared.
    await saveAnswers(f, sessionId, [
      [f.shortId, { response_text: 'wiclo' }],
      [frequencyId, { response_text: '125.51' }],
      [f.dialogId, { blanks: [{ blank_index: 0, response_text: 'cleraed' }] }],
    ])

    await finishSeedSession(f.student, sessionId)

    const rows = await answerRows(f, sessionId)
    expect(rows).toHaveLength(3)
    expect(rows).toEqual(
      expect.arrayContaining([
        { question_id: f.shortId, is_correct: true, blank_index: null },
        { question_id: frequencyId, is_correct: false, blank_index: null },
        { question_id: f.dialogId, is_correct: true, blank_index: 0 },
      ]),
    )
  })
})
