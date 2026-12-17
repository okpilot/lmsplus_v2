import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetUnsavedAnswers,
  releaseSkippedAnswer,
  skipAnswerSend,
  trackAnswerSend,
  whenAnswersSettled,
} from '../_utils/unsaved-answers'
import { buildExamAnswerHandlers } from './exam-answer-handlers'

const recordAnswer = vi.fn()
const getQuestionId = vi.fn()
const rollback = vi.fn()
const getAnswer = vi.fn()
const getAccepted = vi.fn()
const markAnswerState = vi.fn()
const markSaved = vi.fn()
const markSaving = vi.fn()
const clearSaving = vi.fn()
const resendAccepted = vi.fn()
const release = vi.fn()

const flush = () => new Promise((r) => setTimeout(r, 0))

function build(onRecorded: () => Promise<unknown>) {
  return buildExamAnswerHandlers({
    recordAnswer,
    getQuestionId,
    getAnswer,
    getAccepted,
    markAnswerState,
    rollback,
    markSaved,
    markSaving,
    clearSaving,
    onRecorded,
    resendAccepted,
    release,
    isUncertain: () => false,
  } as unknown as Parameters<typeof buildExamAnswerHandlers>[0])
}

beforeEach(() => {
  vi.resetAllMocks()
  recordAnswer.mockReturnValue(true)
  getQuestionId.mockReturnValue('q1')
})

describe('buildExamAnswerHandlers — refused change with a stored answer', () => {
  it('puts the stored answer back, shows it as saved and frees the question', async () => {
    getAnswer.mockReturnValue({ selectedOptionId: 'opt-b' })
    rollback.mockReturnValue({ selectedOptionId: 'opt-a' })
    await build(async () => 'rejected').handleSelectAnswer('opt-b')
    await flush()
    expect(rollback).toHaveBeenCalledWith('q1')
    expect(markSaved).toHaveBeenCalledWith('q1', { selectedOptionId: 'opt-a' })
    expect(clearSaving).toHaveBeenCalledWith('q1')
    expect(resendAccepted).not.toHaveBeenCalled()
  })
})

describe('buildExamAnswerHandlers — skipped change', () => {
  it('keeps the question saving until the stored answer is sent again, and shows no cue when that send fails', async () => {
    rollback.mockReturnValue({ selectedOptionId: 'opt-a' })
    let finish: (outcome: string) => void = () => undefined
    resendAccepted.mockReturnValue(new Promise((r) => (finish = r)))
    await build(async () => 'skipped').handleSelectAnswer('opt-b')
    await flush()
    expect(clearSaving).not.toHaveBeenCalled()
    finish('failed')
    await flush()
    expect(clearSaving).toHaveBeenCalledWith('q1')
    expect(markSaved).not.toHaveBeenCalled()
  })
})

describe('buildExamAnswerHandlers — the same reconcilers for Finish', () => {
  it('sends the stored answer again for the named question', async () => {
    rollback.mockReturnValue({ selectedOptionId: 'opt-a' })
    resendAccepted.mockResolvedValue('saved')
    await build(async () => 'saved').onSkipped('q7')
    expect(rollback).toHaveBeenCalledWith('q7')
    expect(resendAccepted).toHaveBeenCalledWith('q7', { selectedOptionId: 'opt-a' })
    expect(markSaved).toHaveBeenCalledWith('q7', { selectedOptionId: 'opt-a' })
  })
})

describe('buildExamAnswerHandlers — a skipped send that is not tracked again', () => {
  it('releases the question when the send again returns no outcome, so Finish does not wait', async () => {
    rollback.mockReturnValue({ selectedOptionId: 'opt-a' })
    resendAccepted.mockResolvedValue(undefined)
    await build(async () => 'skipped').onSkipped('q7')
    expect(release).toHaveBeenCalledWith('q7')
    expect(markSaved).not.toHaveBeenCalled()
  })

  it('releases the question when the send again throws', async () => {
    rollback.mockReturnValue({ selectedOptionId: 'opt-a' })
    resendAccepted.mockRejectedValue(new Error('network'))
    await build(async () => 'skipped')
      .onSkipped('q7')
      .catch(() => undefined)
    expect(release).toHaveBeenCalledWith('q7')
  })

  it('releases after a saved send too', async () => {
    rollback.mockReturnValue({ selectedOptionId: 'opt-a' })
    resendAccepted.mockResolvedValue('saved')
    await build(async () => 'skipped').onSkipped('q7')
    expect(markSaved).toHaveBeenCalledWith('q7', { selectedOptionId: 'opt-a' })
    expect(release).toHaveBeenCalledWith('q7')
  })
})

describe('buildExamAnswerHandlers — Finish after a skipped send that is not tracked again', () => {
  it('lets whenAnswersSettled resolve', async () => {
    _resetUnsavedAnswers()
    trackAnswerSend({ sessionId: 's1', questionId: 'q7', input: 'x' })
    skipAnswerSend({ sessionId: 's1', questionId: 'q7', input: 'x' })
    release.mockImplementation((q: string) => releaseSkippedAnswer('s1', q))
    rollback.mockReturnValue({ selectedOptionId: 'opt-a' })
    resendAccepted.mockResolvedValue(undefined)
    let settled = false
    void whenAnswersSettled('s1').then(() => {
      settled = true
    })
    await flush()
    expect(settled).toBe(false)
    await build(async () => 'skipped').onSkipped('q7')
    await flush()
    expect(settled).toBe(true)
  })
})
