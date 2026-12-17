import { beforeEach, describe, expect, it } from 'vitest'
import {
  _resetUnsavedAnswers,
  failedAnswers,
  isAnswerUncertain,
  markAnswerUncertain,
  settleAnswerSend,
  trackAnswerSend,
} from './unsaved-answers'

const S = 's1'
const Q = 'q1'
const input = { v: 1 }

beforeEach(() => _resetUnsavedAnswers())

describe('isAnswerUncertain', () => {
  it('is false with no entry', () => {
    expect(isAnswerUncertain(S, Q)).toBe(false)
  })

  it('is true after a send was marked uncertain, and survives a failed settle and a re-track', () => {
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    markAnswerUncertain({ sessionId: S, questionId: Q, input })
    expect(isAnswerUncertain(S, Q)).toBe(true)
    settleAnswerSend({ sessionId: S, questionId: Q, input, settled: false })
    expect(isAnswerUncertain(S, Q)).toBe(true)
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    expect(isAnswerUncertain(S, Q)).toBe(true)
  })

  it('is false once the entry settled', () => {
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    markAnswerUncertain({ sessionId: S, questionId: Q, input })
    settleAnswerSend({ sessionId: S, questionId: Q, input, settled: true })
    expect(isAnswerUncertain(S, Q)).toBe(false)
  })
})

describe('failedAnswers — uncertain', () => {
  it('returns the inherited flag per entry', () => {
    trackAnswerSend({ sessionId: S, questionId: Q, input })
    markAnswerUncertain({ sessionId: S, questionId: Q, input })
    settleAnswerSend({ sessionId: S, questionId: Q, input, settled: false })
    expect(failedAnswers(S)).toEqual([
      { questionId: Q, input, accepted: undefined, uncertain: true },
    ])
  })
})
