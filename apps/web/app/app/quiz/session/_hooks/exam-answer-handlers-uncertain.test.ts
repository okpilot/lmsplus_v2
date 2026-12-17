import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetUnsavedAnswers,
  markAnswerUncertain,
  skipAnswerSend,
  trackAnswerSend,
  whenAnswersSettled,
} from '../_utils/unsaved-answers'
import { buildExamAnswerHandlers } from './exam-answer-handlers'

const SESSION = 's1'
const Q = 'q1'
const A = { selectedOptionId: 'a', responseTimeMs: 1 }
const B = { selectedOptionId: 'b', responseTimeMs: 1 }

const rollback = vi.fn()
const markSaved = vi.fn()
const markAnswerState = vi.fn()
const resendAccepted = vi.fn()
const release = vi.fn()
let stored: typeof A | undefined

beforeEach(() => {
  vi.resetAllMocks()
  _resetUnsavedAnswers()
  stored = undefined
})

function build(uncertain: boolean) {
  return buildExamAnswerHandlers({
    recordAnswer: () => true,
    getQuestionId: () => Q,
    getAnswer: () => B,
    getAccepted: () => stored,
    rollback,
    markSaved,
    markSaving: vi.fn(),
    clearSaving: vi.fn(),
    markAnswerState,
    resendAccepted,
    release,
    isUncertain: () => uncertain,
  })
}

describe('onSkipped — after an uncertain send', () => {
  it('(i) a first answer is unknown with the screen answer kept: no rollback, no continued, released', async () => {
    await build(true).onSkipped(Q)
    expect(rollback).not.toHaveBeenCalled()
    expect(resendAccepted).not.toHaveBeenCalled()
    expect(markSaved).not.toHaveBeenCalled()
    expect(markAnswerState).toHaveBeenCalledTimes(1)
    expect(markAnswerState).toHaveBeenCalledWith(Q, { kind: 'unknown', newId: 'b' })
    expect(release).toHaveBeenCalledWith(Q)
  })

  it('(i) the entry is released so Finish does not wait forever', async () => {
    const input = { x: 1 }
    trackAnswerSend({ sessionId: SESSION, questionId: Q, input })
    markAnswerUncertain({ sessionId: SESSION, questionId: Q, input })
    skipAnswerSend({ sessionId: SESSION, questionId: Q, input })
    const { releaseSkippedAnswer } = await import('../_utils/unsaved-answers')
    const handlers = buildExamAnswerHandlers({
      ...{
        recordAnswer: () => true,
        getQuestionId: () => Q,
        getAnswer: () => B,
        getAccepted: () => undefined,
        rollback,
        markSaved,
        markSaving: vi.fn(),
        clearSaving: vi.fn(),
        markAnswerState,
        resendAccepted,
      },
      release: (id) => releaseSkippedAnswer(SESSION, id),
      isUncertain: () => true,
    })
    await handlers.onSkipped(Q)
    await expect(whenAnswersSettled(SESSION)).resolves.toBeUndefined()
  })

  it('(i) release still runs when markAnswerState throws', async () => {
    markAnswerState.mockImplementation(() => {
      throw new Error('boom')
    })
    await expect(build(true).onSkipped(Q)).rejects.toThrow('boom')
    expect(release).toHaveBeenCalledWith(Q)
  })

  it('(i) release still runs when the resend of the stored answer throws', async () => {
    stored = A
    resendAccepted.mockRejectedValue(new Error('boom'))
    await expect(build(true).onSkipped(Q)).rejects.toThrow('boom')
    expect(release).toHaveBeenCalledWith(Q)
  })

  it('(iii) a change whose resend of the stored answer is saved rolls back and is continued', async () => {
    stored = A
    rollback.mockReturnValue(A)
    resendAccepted.mockResolvedValue('saved')
    await build(true).onSkipped(Q)
    expect(resendAccepted).toHaveBeenCalledWith(Q, A)
    expect(rollback).toHaveBeenCalledWith(Q)
    expect(markSaved).toHaveBeenCalledWith(Q, A)
    expect(markAnswerState).toHaveBeenCalledWith(Q, {
      kind: 'continued',
      newId: 'b',
      oldId: 'a',
    })
    expect(release).toHaveBeenCalledWith(Q)
  })

  it.each(['rejected', 'failed', 'skipped', undefined])(
    '(iv) a change whose resend ends %s is unknown, with no rollback',
    async (outcome) => {
      stored = A
      resendAccepted.mockResolvedValue(outcome)
      await build(true).onSkipped(Q)
      expect(rollback).not.toHaveBeenCalled()
      expect(markSaved).not.toHaveBeenCalled()
      expect(markAnswerState).toHaveBeenCalledTimes(1)
      expect(markAnswerState).toHaveBeenCalledWith(
        Q,
        expect.objectContaining({ kind: 'unknown', newId: 'b', oldId: 'a' }),
      )
      expect(release).toHaveBeenCalledWith(Q)
    },
  )

  it('a certain skip still rolls back and is continued', async () => {
    rollback.mockReturnValue(undefined)
    await build(false).onSkipped(Q)
    expect(rollback).toHaveBeenCalledWith(Q)
    expect(markAnswerState).toHaveBeenCalledWith(Q, expect.objectContaining({ kind: 'continued' }))
  })
})
