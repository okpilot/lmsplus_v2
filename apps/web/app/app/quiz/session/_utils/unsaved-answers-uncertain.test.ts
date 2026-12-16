import { beforeEach, describe, expect, it } from 'vitest'
import {
  _resetUnsavedAnswers,
  blockingAnswers,
  markAnswerUncertain,
  settleAnswerSend,
  trackAnswerSend,
} from './unsaved-answers'

const S = 'session-1'
const KEY = { sessionId: S, questionId: 'q' }

beforeEach(() => _resetUnsavedAnswers())

describe('unsaved answers — an answer a thrown save may have replaced', () => {
  it('blocks a failed accepted send once it is marked uncertain', () => {
    const input = { a: 1 }
    trackAnswerSend({ ...KEY, input, accepted: true })
    markAnswerUncertain({ ...KEY, input })
    settleAnswerSend({ ...KEY, input, settled: false })
    expect(blockingAnswers(S)).toHaveLength(1)
  })

  it('carries the mark over to the send that replaces the entry', () => {
    const b = { b: 1 }
    const a = { a: 1 }
    trackAnswerSend({ ...KEY, input: b })
    markAnswerUncertain({ ...KEY, input: b })
    trackAnswerSend({ ...KEY, input: a, accepted: true })
    settleAnswerSend({ ...KEY, input: a, settled: false })
    expect(blockingAnswers(S)).toHaveLength(1)
  })

  it('drops the mark with the entry when the send settles, and a later send starts clean', () => {
    const b = { b: 1 }
    const a = { a: 1 }
    trackAnswerSend({ ...KEY, input: b })
    markAnswerUncertain({ ...KEY, input: b })
    settleAnswerSend({ ...KEY, input: b, settled: true })
    trackAnswerSend({ ...KEY, input: a, accepted: true })
    settleAnswerSend({ ...KEY, input: a, settled: false })
    expect(blockingAnswers(S)).toEqual([])
  })

  it('ignores a mark for a send that is no longer the latest', () => {
    const b = { b: 1 }
    const a = { a: 1 }
    trackAnswerSend({ ...KEY, input: b })
    trackAnswerSend({ ...KEY, input: a, accepted: true })
    markAnswerUncertain({ ...KEY, input: b })
    settleAnswerSend({ ...KEY, input: a, settled: false })
    expect(blockingAnswers(S)).toEqual([])
  })

  it('marks idempotently', () => {
    const input = { a: 1 }
    trackAnswerSend({ ...KEY, input, accepted: true })
    markAnswerUncertain({ ...KEY, input })
    markAnswerUncertain({ ...KEY, input })
    settleAnswerSend({ ...KEY, input, settled: false })
    expect(blockingAnswers(S)).toHaveLength(1)
  })
})
