import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildExamAnswerHandlers } from './exam-answer-handlers'

const recordAnswer = vi.fn()
const rollback = vi.fn()
const getQuestionId = vi.fn()
const markSaved = vi.fn()
const markSaving = vi.fn()
const clearSaving = vi.fn()
const resendAccepted = vi.fn()
const release = vi.fn()

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  vi.resetAllMocks()
})

describe('buildExamAnswerHandlers — a refused change', () => {
  it('puts the old answer back on the changed question when the server refuses the new one', async () => {
    recordAnswer.mockReturnValue(true)
    rollback.mockReturnValue({ selectedOptionId: 'opt-a', responseTimeMs: 5 })
    getQuestionId.mockReturnValue('q1')
    const onRecorded = vi.fn(async () => {
      getQuestionId.mockReturnValue('q2')
      return 'rejected' as const
    })
    const handlers = buildExamAnswerHandlers({
      recordAnswer,
      getQuestionId,
      rollback,
      markSaved,
      markSaving,
      clearSaving,
      onRecorded,
      resendAccepted,
      release,
    } as Parameters<typeof buildExamAnswerHandlers>[0])
    await handlers.handleSelectAnswer('opt-b')
    await flush()
    expect(rollback).toHaveBeenCalledWith('q1')
    expect(rollback).toHaveBeenCalledTimes(1)
    expect(markSaved).not.toHaveBeenCalled()
  })
})
