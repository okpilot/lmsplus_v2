import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildExamAnswerHandlers } from './exam-answer-handlers'

const recordAnswer = vi.fn()
const getQuestionId = vi.fn()
const rollback = vi.fn()
const markSaved = vi.fn()
const markSaving = vi.fn()
const clearSaving = vi.fn()
const resendAccepted = vi.fn()

const flush = () => new Promise((r) => setTimeout(r, 0))

function build(onRecorded: () => Promise<unknown>) {
  return buildExamAnswerHandlers({
    recordAnswer,
    getQuestionId,
    rollback,
    markSaved,
    markSaving,
    clearSaving,
    onRecorded,
    resendAccepted,
  } as unknown as Parameters<typeof buildExamAnswerHandlers>[0])
}

beforeEach(() => {
  vi.resetAllMocks()
  recordAnswer.mockReturnValue(true)
  getQuestionId.mockReturnValue('q1')
})

describe('buildExamAnswerHandlers — refused change with a stored answer', () => {
  it('puts the stored answer back without a saved mark and frees the question', async () => {
    rollback.mockReturnValue({ selectedOptionId: 'opt-a' })
    await build(async () => 'rejected').handleSelectAnswer('opt-b')
    await flush()
    expect(rollback).toHaveBeenCalledWith('q1')
    expect(markSaved).not.toHaveBeenCalled()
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
