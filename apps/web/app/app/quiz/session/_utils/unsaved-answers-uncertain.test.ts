import { beforeEach, describe, expect, it, vi } from 'vitest'
import { answerInput } from '@/lib/test-support/answer-input'
import {
  _resetUnsavedAnswers,
  blockingAnswers,
  settleAnswerSend,
  trackAnswerSend,
} from './unsaved-answers'

const S = 'session-1'
const Q = 'q'
const KEY = { sessionId: S, questionId: Q }
const inputB = answerInput({ questionId: Q, answer: { selectedOptionId: 'b' }, seq: 2 })
const inputA = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' }, seq: 3 })

beforeEach(() => _resetUnsavedAnswers())

describe('blockingAnswers — an answer a thrown save may have replaced', () => {
  it('blocks a failed accepted send when the question has a send that threw', () => {
    trackAnswerSend({ ...KEY, input: inputA, accepted: true })
    settleAnswerSend({ ...KEY, input: inputA, settled: false })
    const blocking = blockingAnswers(S, (questionId) => questionId === Q)
    expect(blocking).toEqual([{ questionId: Q, input: inputA, accepted: true }])
  })

  it('does not block a failed accepted send when no send of the question threw', () => {
    trackAnswerSend({ ...KEY, input: inputA, accepted: true })
    settleAnswerSend({ ...KEY, input: inputA, settled: false })
    expect(blockingAnswers(S, () => false)).toEqual([])
    expect(blockingAnswers(S)).toEqual([])
  })

  it('asks about the question of each failed entry, and only about accepted ones', () => {
    const other = answerInput({ questionId: 'q2', answer: { selectedOptionId: 'c' }, seq: 4 })
    const first = answerInput({ questionId: 'q3', answer: { selectedOptionId: 'd' }, seq: 5 })
    trackAnswerSend({ ...KEY, input: inputA, accepted: true })
    settleAnswerSend({ ...KEY, input: inputA, settled: false })
    trackAnswerSend({ sessionId: S, questionId: 'q2', input: other, accepted: true })
    settleAnswerSend({ sessionId: S, questionId: 'q2', input: other, settled: false })
    trackAnswerSend({ sessionId: S, questionId: 'q3', input: first })
    settleAnswerSend({ sessionId: S, questionId: 'q3', input: first, settled: false })
    const hasUncertain = vi.fn((questionId: string) => questionId === 'q2')
    const blocking = blockingAnswers(S, hasUncertain)
    expect(blocking.map((b) => b.questionId).sort()).toEqual(['q2', 'q3'])
    expect(hasUncertain).toHaveBeenCalledWith(Q)
    expect(hasUncertain).toHaveBeenCalledWith('q2')
    expect(hasUncertain).not.toHaveBeenCalledWith('q3')
  })

  it('always blocks a failed send that is not of a stored answer', () => {
    trackAnswerSend({ ...KEY, input: inputB })
    settleAnswerSend({ ...KEY, input: inputB, settled: false })
    expect(blockingAnswers(S, () => false)).toHaveLength(1)
  })

  it('judges a replacing send by the question, not by the entry it replaced', () => {
    trackAnswerSend({ ...KEY, input: inputB })
    trackAnswerSend({ ...KEY, input: inputA, accepted: true })
    settleAnswerSend({ ...KEY, input: inputA, settled: false })
    expect(blockingAnswers(S, () => false)).toEqual([])
    expect(blockingAnswers(S, () => true)).toHaveLength(1)
  })

  it('does not block an entry that settled, whatever the question says', () => {
    trackAnswerSend({ ...KEY, input: inputA, accepted: true })
    settleAnswerSend({ ...KEY, input: inputA, settled: true })
    expect(blockingAnswers(S, () => true)).toEqual([])
  })

  it('ignores the failure of a send that is no longer the latest', () => {
    trackAnswerSend({ ...KEY, input: inputB })
    trackAnswerSend({ ...KEY, input: inputA, accepted: true })
    settleAnswerSend({ ...KEY, input: inputB, settled: false })
    expect(blockingAnswers(S, () => true)).toEqual([])
  })
})
