import { beforeEach, describe, expect, it } from 'vitest'
import { answerInput } from '@/lib/test-support/answer-input'
import {
  _resetUnsavedAnswers,
  failedAnswers,
  releaseSkippedAnswer,
  settleAnswerSend,
  skipAnswerSend,
  trackAnswerSend,
  whenAnswersSettled,
} from './unsaved-answers'

const S = 'session-1'

beforeEach(() => _resetUnsavedAnswers())

describe('whenAnswersSettled', () => {
  it('resolves when the pending send settles as failed', async () => {
    const input = answerInput({ questionId: 'q', answer: { selectedOptionId: 'a' } })
    trackAnswerSend({ sessionId: S, questionId: 'q', input })
    const p = whenAnswersSettled(S)
    settleAnswerSend({ sessionId: S, questionId: 'q', input, settled: false })
    await expect(p).resolves.toBeUndefined()
    expect(failedAnswers(S)).toEqual([{ questionId: 'q', input, accepted: undefined }])
  })

  it('keeps waiting while a skipped send has no stored answer sent again, then resolves on release', async () => {
    const input = answerInput({ questionId: 'q', answer: { selectedOptionId: 'a' } })
    let done = false
    trackAnswerSend({ sessionId: S, questionId: 'q', input })
    skipAnswerSend({ sessionId: S, questionId: 'q', input })
    const p = whenAnswersSettled(S).then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    releaseSkippedAnswer(S, 'q')
    await p
    expect(done).toBe(true)
  })

  it('resolves when a skipped send is replaced by the send of the stored answer that then settles', async () => {
    const input = answerInput({ questionId: 'q', answer: { selectedOptionId: 'a' } })
    const again = answerInput({ questionId: 'q', answer: { selectedOptionId: 'b' } })
    trackAnswerSend({ sessionId: S, questionId: 'q', input })
    skipAnswerSend({ sessionId: S, questionId: 'q', input })
    trackAnswerSend({ sessionId: S, questionId: 'q', input: again, accepted: true })
    releaseSkippedAnswer(S, 'q')
    const p = whenAnswersSettled(S)
    settleAnswerSend({ sessionId: S, questionId: 'q', input: again, settled: true })
    await expect(p).resolves.toBeUndefined()
  })
})
