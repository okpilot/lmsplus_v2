import { beforeEach, describe, expect, it, vi } from 'vitest'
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

describe('buildExamAnswerHandlers — skipped change', () => {
  it('rolls back and sends the accepted answer again for the changed question, not the one on screen', async () => {
    const accepted = { selectedOptionId: 'opt-a' }
    rollback.mockReturnValue(accepted)
    resendAccepted.mockResolvedValue('saved')
    const h = build(async () => {
      getQuestionId.mockReturnValue('q2')
      return 'skipped'
    })
    await h.handleSelectAnswer('opt-b')
    await flush()
    expect(rollback).toHaveBeenCalledWith('q1')
    expect(resendAccepted).toHaveBeenCalledWith('q1', accepted)
    expect(markSaved).toHaveBeenCalledWith('q1', accepted)
    expect(markAnswerState).toHaveBeenCalledWith('q1', {
      kind: 'continued',
      newId: 'opt-b',
      oldId: 'opt-a',
    })
    expect(clearSaving).toHaveBeenCalledWith('q1')
  })

  it('sends nothing again when a skipped answer had no accepted answer', async () => {
    rollback.mockReturnValue(undefined)
    const h = build(async () => 'skipped')
    await h.handleSelectAnswer('opt-b')
    await flush()
    expect(resendAccepted).not.toHaveBeenCalled()
    expect(markAnswerState).toHaveBeenCalledWith('q1', {
      kind: 'continued',
      newId: 'opt-b',
      oldId: undefined,
    })
    expect(clearSaving).toHaveBeenCalledWith('q1')
  })
})

describe('buildExamAnswerHandlers — saving marks', () => {
  it('marks the question saving on a record and clears it after a failed outcome', async () => {
    const h = build(async () => 'failed')
    await h.handleSelectAnswer('opt-b')
    await flush()
    expect(markSaving).toHaveBeenCalledWith('q1')
    expect(clearSaving).toHaveBeenCalledWith('q1')
    expect(markSaved).not.toHaveBeenCalled()
  })

  it('clears the saving mark when the save is saved', async () => {
    const h = build(async () => 'saved')
    await h.handleSelectAnswer('opt-b')
    await flush()
    expect(markSaved).toHaveBeenCalledWith('q1', { selectedOptionId: 'opt-b' })
    expect(clearSaving).toHaveBeenCalledWith('q1')
  })
})
