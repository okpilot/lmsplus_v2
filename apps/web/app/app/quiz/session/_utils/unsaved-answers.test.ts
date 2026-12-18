import { beforeEach, describe, expect, it } from 'vitest'
import { answerInput } from '@/lib/test-support/answer-input'
import {
  _resetUnsavedAnswers,
  failedAnswers,
  hasOpenSend,
  isAcceptedSend,
  settleAnswerSend,
  trackAnswerSend,
} from './unsaved-answers'

const S = 'session-1'
const Q = 'question-1'

beforeEach(() => {
  _resetUnsavedAnswers()
})

describe('unsaved answers', () => {
  it('lists an answer whose save failed', () => {
    const input = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } })
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    settleAnswerSend({ sessionId: S, questionId: Q, input, settled: false })
    expect(failedAnswers(S)).toEqual([{ questionId: Q, input }])
  })

  it('does not list an answer whose save landed', () => {
    const input = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } })
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    settleAnswerSend({ sessionId: S, questionId: Q, input, settled: true })
    expect(failedAnswers(S)).toEqual([])
  })

  it('does not list an answer that is still being sent', () => {
    trackAnswerSend({
      sessionId: S,
      questionId: Q,
      input: answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } }),
    })
    expect(failedAnswers(S)).toEqual([])
  })

  it('replaces an older failed answer when a newer one is sent', () => {
    const older = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } })
    const newer = answerInput({ questionId: Q, answer: { selectedOptionId: 'b' }, seq: 2 })
    trackAnswerSend({ sessionId: S, questionId: Q, input: older })
    settleAnswerSend({ sessionId: S, questionId: Q, input: older, settled: false })
    trackAnswerSend({ sessionId: S, questionId: Q, input: newer })
    expect(failedAnswers(S)).toEqual([])
    settleAnswerSend({ sessionId: S, questionId: Q, input: newer, settled: false })
    expect(failedAnswers(S)).toEqual([{ questionId: Q, input: newer }])
  })

  it('ignores an older send that fails after a newer one started', () => {
    const older = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } })
    const newer = answerInput({ questionId: Q, answer: { selectedOptionId: 'b' }, seq: 2 })
    trackAnswerSend({ sessionId: S, questionId: Q, input: older })
    trackAnswerSend({ sessionId: S, questionId: Q, input: newer })
    settleAnswerSend({ sessionId: S, questionId: Q, input: older, settled: false })
    expect(failedAnswers(S)).toEqual([])
  })

  it('keeps a newer failure when an older send succeeds late', () => {
    const older = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } })
    const newer = answerInput({ questionId: Q, answer: { selectedOptionId: 'b' }, seq: 2 })
    trackAnswerSend({ sessionId: S, questionId: Q, input: older })
    trackAnswerSend({ sessionId: S, questionId: Q, input: newer })
    settleAnswerSend({ sessionId: S, questionId: Q, input: newer, settled: false })
    settleAnswerSend({ sessionId: S, questionId: Q, input: older, settled: true })
    expect(failedAnswers(S)).toEqual([{ questionId: Q, input: newer }])
  })

  it('keeps sessions separate', () => {
    const input = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } })
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    settleAnswerSend({ sessionId: S, questionId: Q, input, settled: false })
    expect(failedAnswers(S)).toEqual([{ questionId: Q, input }])
    expect(failedAnswers('session-2')).toEqual([])
  })
})

describe('hasOpenSend and isAcceptedSend', () => {
  it('has an open send while a send is pending or failed, and none once it settled', () => {
    const input = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } })
    expect(hasOpenSend(S, Q)).toBe(false)
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    expect(hasOpenSend(S, Q)).toBe(true)
    settleAnswerSend({ sessionId: S, questionId: Q, input, settled: false })
    expect(hasOpenSend(S, Q)).toBe(true)
    settleAnswerSend({ sessionId: S, questionId: Q, input, settled: true })
    expect(hasOpenSend(S, Q)).toBe(false)
  })

  it('tells an accepted send from a user send', () => {
    const input = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' } })
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    expect(isAcceptedSend(S, Q)).toBe(false)
    trackAnswerSend({ sessionId: S, questionId: Q, input, accepted: true })
    expect(isAcceptedSend(S, Q)).toBe(true)
    expect(isAcceptedSend(S, 'other')).toBe(false)
  })
})
