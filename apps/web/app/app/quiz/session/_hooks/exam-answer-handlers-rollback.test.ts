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
      markRefused: vi.fn(),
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

describe('buildExamAnswerHandlers — a refused save keeps its reason', () => {
  function build(onRecorded?: Parameters<typeof buildExamAnswerHandlers>[0]['onRecorded']) {
    const markRefused = vi.fn()
    recordAnswer.mockReturnValue(true)
    getQuestionId.mockReturnValue('q1')
    const handlers = buildExamAnswerHandlers({
      recordAnswer,
      getQuestionId,
      rollback,
      markSaved,
      markSaving,
      clearSaving,
      markRefused,
      onRecorded,
      resendAccepted,
      release,
    })
    return { handlers, markRefused }
  }

  it('marks the question refused with the reason before it rolls back', async () => {
    const order: string[] = []
    const { handlers, markRefused } = build(async (_draft, onRefused) => {
      onRefused?.('This session has already ended.')
      return 'rejected'
    })
    markRefused.mockImplementation(() => order.push('refused'))
    rollback.mockImplementation(() => order.push('rollback'))
    await handlers.handleSelectAnswer('opt-b')
    await flush()
    expect(markRefused).toHaveBeenCalledWith('q1', 'This session has already ended.')
    expect(order).toEqual(['refused', 'rollback'])
  })

  it('marks nothing refused when the send never reported a reason', async () => {
    const { handlers, markRefused } = build(async () => 'rejected')
    await handlers.handleSelectAnswer('opt-b')
    await flush()
    expect(rollback).toHaveBeenCalledWith('q1')
    expect(markRefused).not.toHaveBeenCalled()
  })

  it('marks a question refused when a re-send is rejected with a reason, and rolls back', () => {
    const { handlers, markRefused } = build()
    handlers.onRejected('q3', 'This session has already ended.')
    expect(rollback).toHaveBeenCalledWith('q3')
    expect(markRefused).toHaveBeenCalledWith('q3', 'This session has already ended.')
  })

  it('rolls back without a refused mark when a re-send is rejected with no reason', () => {
    const { handlers, markRefused } = build()
    handlers.onRejected('q3')
    expect(rollback).toHaveBeenCalledWith('q3')
    expect(markRefused).not.toHaveBeenCalled()
  })

  it('never marks refused for a skipped send', async () => {
    rollback.mockReturnValue({ selectedOptionId: 'opt-a', responseTimeMs: 5 })
    resendAccepted.mockResolvedValue('rejected')
    const { handlers, markRefused } = build()
    await handlers.onSkipped('q1')
    expect(markRefused).not.toHaveBeenCalled()
  })
})
