import { beforeEach, describe, expect, it } from 'vitest'
import { answerInput } from '@/lib/test-support/answer-input'
import { emptyModel, hasUncertain, type QuestionModel, reduce } from './answer-model'
import {
  _resetUnsavedAnswers,
  failedAnswers,
  hasOpenSend,
  isAcceptedSend,
  releaseSkippedAnswer,
  settleAnswerSend,
  skipAnswerSend,
  trackAnswerSend,
} from './unsaved-answers'

const S = 's1'
const Q = 'q1'
const KEY = { sessionId: S, questionId: Q }
const input = answerInput({ questionId: Q, answer: { selectedOptionId: 'b' }, seq: 2 })

beforeEach(() => _resetUnsavedAnswers())

describe('hasOpenSend', () => {
  it('is false with no entry', () => {
    expect(hasOpenSend(S, Q)).toBe(false)
  })

  it('is true while the send is pending and after it failed', () => {
    trackAnswerSend({ ...KEY, input })
    expect(hasOpenSend(S, Q)).toBe(true)
    settleAnswerSend({ ...KEY, input, settled: false })
    expect(hasOpenSend(S, Q)).toBe(true)
  })

  it('is true for a skipped send until it is released', () => {
    trackAnswerSend({ ...KEY, input })
    skipAnswerSend({ ...KEY, input })
    expect(hasOpenSend(S, Q)).toBe(true)
    releaseSkippedAnswer(S, Q)
    expect(hasOpenSend(S, Q)).toBe(false)
  })

  it('is false once the send settled, and for another question or session', () => {
    trackAnswerSend({ ...KEY, input })
    expect(hasOpenSend(S, 'other')).toBe(false)
    expect(hasOpenSend('other', Q)).toBe(false)
    settleAnswerSend({ ...KEY, input, settled: true })
    expect(hasOpenSend(S, Q)).toBe(false)
  })
})

describe('isAcceptedSend', () => {
  it('is false with no entry and for a send of a new answer', () => {
    expect(isAcceptedSend(S, Q)).toBe(false)
    trackAnswerSend({ ...KEY, input })
    expect(isAcceptedSend(S, Q)).toBe(false)
  })

  it('is true for a send of the stored answer, and false again once a new answer replaces it', () => {
    const pin = answerInput({ questionId: Q, answer: { selectedOptionId: 'a' }, seq: 3 })
    trackAnswerSend({ ...KEY, input: pin, accepted: true })
    expect(isAcceptedSend(S, Q)).toBe(true)
    trackAnswerSend({ ...KEY, input })
    expect(isAcceptedSend(S, Q)).toBe(false)
  })
})

describe('failedAnswers — the entry no longer carries an uncertain flag', () => {
  it('lists the question, the input and whether it repeats the stored answer', () => {
    trackAnswerSend({ ...KEY, input, accepted: true })
    settleAnswerSend({ ...KEY, input, settled: false })
    const [entry] = failedAnswers(S)
    expect(entry).toEqual({ questionId: Q, input, accepted: true })
    expect(Object.keys(entry ?? {})).not.toContain('uncertain')
  })
})

describe('the model decides whether a save call threw and was not ruled out', () => {
  const idle = { changing: false, ledgerOpen: false }
  const sendB: QuestionModel = reduce(
    emptyModel(),
    { type: 'sent', draft: { selectedOptionId: 'b' }, seq: 2, pin: false },
    idle,
  ).model

  it('is false before any throw', () => {
    expect(hasUncertain(sendB)).toBe(false)
  })

  it('is true after a throw, and survives a refusal that is session-wide', () => {
    const thrown = reduce(sendB, { type: 'thrown', seq: 2 }, idle).model
    expect(hasUncertain(thrown)).toBe(true)
    const refused = reduce(
      thrown,
      { type: 'rejected', seq: 2, refusal: { reason: 'ended', sameResult: false } },
      idle,
    ).model
    expect(hasUncertain(refused)).toBe(true)
  })

  it('is false once a refusal that depends only on the input rules the send out', () => {
    const thrown = reduce(sendB, { type: 'thrown', seq: 2 }, idle).model
    const refused = reduce(
      thrown,
      { type: 'rejected', seq: 2, refusal: { reason: 'no question', sameResult: true } },
      idle,
    ).model
    expect(hasUncertain(refused)).toBe(false)
  })

  it('is false once the send is saved', () => {
    const thrown = reduce(sendB, { type: 'thrown', seq: 2 }, idle).model
    expect(hasUncertain(reduce(thrown, { type: 'saved', seq: 2 }, idle).model)).toBe(false)
  })
})
