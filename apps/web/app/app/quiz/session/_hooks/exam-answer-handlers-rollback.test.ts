import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildExamAnswerHandlers } from './exam-answer-handlers'

const recordAnswer = vi.fn()
const rollback = vi.fn()
const getQuestionId = vi.fn()
const getAnswer = vi.fn()
const getAccepted = vi.fn()
const markSaved = vi.fn()
const markSaving = vi.fn()
const clearSaving = vi.fn()
const resendAccepted = vi.fn()
const release = vi.fn()
const markAnswerState = vi.fn()

const flush = () => new Promise((r) => setTimeout(r, 0))
const REASON = 'This session has already ended.'
const A = { selectedOptionId: 'opt-a', responseTimeMs: 5 }
const B = { selectedOptionId: 'opt-b', responseTimeMs: 6 }

beforeEach(() => {
  vi.resetAllMocks()
})

function build(onRecorded?: Parameters<typeof buildExamAnswerHandlers>[0]['onRecorded']) {
  recordAnswer.mockReturnValue(true)
  getQuestionId.mockReturnValue('q1')
  return buildExamAnswerHandlers({
    recordAnswer,
    getQuestionId,
    getAnswer,
    getAccepted,
    rollback,
    markSaved,
    markSaving,
    clearSaving,
    markAnswerState,
    onRecorded,
    resendAccepted,
    release,
    isUncertain: () => false,
  })
}

describe('buildExamAnswerHandlers — a refused change', () => {
  it('puts the old answer back on the changed question when the server refuses the new one', async () => {
    rollback.mockReturnValue(A)
    const onRecorded = vi.fn(async () => {
      getQuestionId.mockReturnValue('q2')
      return 'rejected' as const
    })
    await build(onRecorded).handleSelectAnswer('opt-b')
    await flush()
    expect(rollback).toHaveBeenCalledWith('q1')
    expect(rollback).toHaveBeenCalledTimes(1)
  })

  it('T1: keeps both answers and the reason, and restores the saved mark of the answer put back', async () => {
    rollback.mockReturnValue(A)
    const { handleSelectAnswer } = build(async (_draft, onRefused) => {
      onRefused?.(REASON)
      return 'rejected'
    })
    await handleSelectAnswer('opt-b')
    await flush()
    expect(markSaved).toHaveBeenCalledWith('q1', A)
    expect(markAnswerState).toHaveBeenCalledWith('q1', {
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: REASON,
    })
  })

  it('marks the saved answer saved before it sets the state, so the state outlives the mark', async () => {
    rollback.mockReturnValue(A)
    const order: string[] = []
    markSaved.mockImplementation(() => order.push('saved'))
    markAnswerState.mockImplementation(() => order.push('state'))
    await build(async () => 'rejected').handleSelectAnswer('opt-b')
    await flush()
    expect(order).toEqual(['saved', 'state'])
  })

  it('T2: a refusal with no message is still marked, with no reason', async () => {
    rollback.mockReturnValue(A)
    await build(async () => 'rejected').handleSelectAnswer('opt-b')
    await flush()
    expect(markAnswerState).toHaveBeenCalledWith('q1', {
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: undefined,
    })
  })

  it('T4: a refused first answer has no earlier answer and no saved mark', async () => {
    rollback.mockReturnValue(undefined)
    await build(async (_draft, onRefused) => {
      onRefused?.(REASON)
      return 'rejected'
    }).handleSelectAnswer('opt-b')
    await flush()
    expect(markSaved).not.toHaveBeenCalled()
    expect(markAnswerState).toHaveBeenCalledWith('q1', {
      kind: 'refused',
      newId: 'opt-b',
      oldId: undefined,
      reason: REASON,
    })
  })
})

describe('buildExamAnswerHandlers — a re-send the server rejected', () => {
  it('rolls back, restores the saved mark and marks the question refused with the answer on screen', () => {
    getAnswer.mockReturnValue(B)
    rollback.mockReturnValue(A)
    build().onRejected('q3', REASON)
    expect(getAnswer).toHaveBeenCalledWith('q3')
    expect(rollback).toHaveBeenCalledWith('q3')
    expect(markSaved).toHaveBeenCalledWith('q3', A)
    expect(markAnswerState).toHaveBeenCalledWith('q3', {
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: REASON,
    })
  })

  it('marks a refused re-send with no reason', () => {
    getAnswer.mockReturnValue(B)
    rollback.mockReturnValue(A)
    build().onRejected('q3')
    expect(markAnswerState).toHaveBeenCalledWith('q3', {
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: undefined,
    })
  })

  it('says nothing when the answer on screen is the stored one', () => {
    getAnswer.mockReturnValue(A)
    rollback.mockReturnValue(A)
    build().onRejected('q3', REASON)
    expect(rollback).toHaveBeenCalledWith('q3')
    expect(markAnswerState).not.toHaveBeenCalled()
    expect(markSaved).not.toHaveBeenCalled()
  })
})

describe('buildExamAnswerHandlers — a skipped send', () => {
  it('never marks refused for a skipped send', async () => {
    getAnswer.mockReturnValue(B)
    rollback.mockReturnValue(A)
    resendAccepted.mockResolvedValue('rejected')
    await build().onSkipped('q1')
    expect(markAnswerState).not.toHaveBeenCalledWith(
      'q1',
      expect.objectContaining({ kind: 'refused' }),
    )
  })

  it('P-C1: marks continued after the stored answer was sent again, not before', async () => {
    const order: string[] = []
    getAnswer.mockReturnValue(B)
    rollback.mockReturnValue(A)
    resendAccepted.mockImplementation(async () => {
      order.push('resend')
      return 'saved'
    })
    markSaved.mockImplementation(() => order.push('saved'))
    markAnswerState.mockImplementation(() => order.push('state'))
    release.mockImplementation(() => order.push('release'))
    await build().onSkipped('q1')
    expect(order).toEqual(['resend', 'saved', 'state', 'release'])
    expect(markAnswerState).toHaveBeenCalledWith('q1', {
      kind: 'continued',
      newId: 'opt-b',
      oldId: 'opt-a',
    })
  })

  it('marks continued with the draft the settle passes, even when the screen moved on', async () => {
    rollback.mockReturnValue(A)
    getAnswer.mockReturnValue(undefined)
    resendAccepted.mockResolvedValue('saved')
    const onRecorded = vi.fn(async () => 'skipped' as const)
    await build(onRecorded).handleSelectAnswer('opt-b')
    await flush()
    expect(markAnswerState).toHaveBeenCalledWith('q1', {
      kind: 'continued',
      newId: 'opt-b',
      oldId: 'opt-a',
    })
  })

  it('marks continued for a first answer, which has no stored answer to send again', async () => {
    getAnswer.mockReturnValue(B)
    rollback.mockReturnValue(undefined)
    await build().onSkipped('q1')
    expect(resendAccepted).not.toHaveBeenCalled()
    expect(markAnswerState).toHaveBeenCalledWith('q1', {
      kind: 'continued',
      newId: 'opt-b',
      oldId: undefined,
    })
  })

  it('marks nothing when the skipped send was a re-send of the stored answer', async () => {
    getAnswer.mockReturnValue(A)
    rollback.mockReturnValue(A)
    resendAccepted.mockResolvedValue('saved')
    await build().onSkipped('q1')
    expect(markAnswerState).not.toHaveBeenCalled()
  })

  it('still releases the question when sending the stored answer again throws', async () => {
    getAnswer.mockReturnValue(B)
    rollback.mockReturnValue(A)
    resendAccepted.mockRejectedValue(new Error('x'))
    await expect(build().onSkipped('q1')).rejects.toThrow('x')
    expect(release).toHaveBeenCalledWith('q1')
  })
})
