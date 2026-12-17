import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRouter } from '@/lib/test-support/mock-router'

const { mockSaveAnswer, mockHandleSubmitSession } = vi.hoisted(() => ({
  mockSaveAnswer: vi.fn(),
  mockHandleSubmitSession: vi.fn(),
}))

vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (...a: unknown[]) => mockSaveAnswer(...a),
  saveQuizPosition: vi.fn(),
}))
vi.mock('../_utils/classify-failure', () => ({ classifyFailure: vi.fn() }))
vi.mock('./quiz-submit', () => ({
  handleSubmitSession: (...a: unknown[]) => mockHandleSubmitSession(...a),
  handleSaveSession: vi.fn(),
  handleDiscardSession: vi.fn(),
}))

import { _resetConnectionState } from '../_utils/connection-state'
import { sendAnswerSave } from '../_utils/progress-sync-saves'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { _resetUnsavedAnswers, blockingAnswers } from '../_utils/unsaved-answers'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { buildExamAnswerHandlers } from './exam-answer-handlers'
import { buildHandleSubmit } from './quiz-submit-handlers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const ENDED = 'This session has already ended.'

let accepted: { selectedOptionId: string; responseTimeMs: number } | undefined

function setup() {
  const rollback = vi.fn()
  const markSaved = vi.fn()
  const clearSaving = vi.fn()
  const markAnswerState = vi.fn()
  const handlers = buildExamAnswerHandlers({
    recordAnswer: () => true,
    getQuestionId: () => Q1,
    rollback,
    markSaved,
    markSaving: vi.fn(),
    clearSaving,
    markAnswerState,
    getAnswer: () => ({ selectedOptionId: 'b', responseTimeMs: 1 }),
    getAccepted: () => accepted,
    onRecorded: (draft, onRefused, onUnknown) =>
      sendAnswerSave({
        sessionId: SESSION,
        questionId: Q1,
        draft,
        startedAt: Date.now(),
        onSuccess: vi.fn(),
        onMappedError: vi.fn(),
        onRefused,
        onUnknown,
      }),
    release: vi.fn(),
    isUncertain: () => false,
    resendAccepted: vi.fn(),
  })
  const deps = {
    userId: 'u',
    sessionId: SESSION,
    router: createMockRouter(),
    setPendingAction: vi.fn(),
    setError: vi.fn(),
    submitted: { current: false },
    inFlight: { current: false },
    answersRef: { current: new Map() },
    navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
    setShowFinishDialog: vi.fn(),
    onRejected: handlers.onRejected,
    onSkipped: handlers.onSkipped,
    onUnknown: handlers.onUnknown,
  }
  return { handlers, deps, rollback, markSaved, clearSaving, markAnswerState }
}

beforeEach(() => {
  accepted = undefined
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  mockHandleSubmitSession.mockResolvedValue(undefined)
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetUnsavedAnswers()
})

/** The first save call throws; the retry is answered with a server message. */
function throwThenEnded() {
  mockSaveAnswer
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValue({ success: false, error: ENDED })
}

describe('an answer whose save threw and was then rejected', () => {
  it('does not roll back or mark saved, and clears the saving state', async () => {
    throwThenEnded()
    const { handlers, rollback, markSaved, clearSaving } = setup()
    await handlers.handleSelectAnswer('b')
    await vi.advanceTimersByTimeAsync(20000)
    expect(mockSaveAnswer).toHaveBeenCalledTimes(2)
    expect(rollback).not.toHaveBeenCalled()
    expect(markSaved).not.toHaveBeenCalled()
    expect(clearSaving).toHaveBeenCalledWith(Q1)
    expect(blockingAnswers(SESSION)).toEqual([])
  })

  it('A4: marks the question unknown with the reason and both answers, not refused', async () => {
    throwThenEnded()
    const { handlers, markAnswerState } = setup()
    await handlers.handleSelectAnswer('b')
    await vi.advanceTimersByTimeAsync(20000)
    expect(markAnswerState).toHaveBeenCalledTimes(1)
    expect(markAnswerState).toHaveBeenCalledWith(Q1, {
      kind: 'unknown',
      newId: 'b',
      oldId: undefined,
      reason: ENDED,
    })
  })

  it('A4: keeps the id of the answer the server stored last as the earlier answer', async () => {
    throwThenEnded()
    accepted = { selectedOptionId: 'a', responseTimeMs: 1 }
    const { handlers, markAnswerState } = setup()
    await handlers.handleSelectAnswer('b')
    await vi.advanceTimersByTimeAsync(20000)
    expect(markAnswerState).toHaveBeenCalledWith(
      Q1,
      expect.objectContaining({ kind: 'unknown', newId: 'b', oldId: 'a' }),
    )
  })

  it('A4: marks it unknown with no reason when the retry was refused with no message', async () => {
    mockSaveAnswer
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ success: false, error: 'Invalid input' })
    const { handlers, markAnswerState } = setup()
    await handlers.handleSelectAnswer('b')
    await vi.advanceTimersByTimeAsync(20000)
    expect(markAnswerState).toHaveBeenCalledWith(Q1, expect.objectContaining({ kind: 'unknown' }))
  })

  it('does not stop the timer submit', async () => {
    throwThenEnded()
    const { handlers, deps } = setup()
    await handlers.handleSelectAnswer('b')
    await vi.advanceTimersByTimeAsync(20000)
    const submit = buildHandleSubmit(deps)()
    await vi.advanceTimersByTimeAsync(10)
    await submit
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('still rolls back when the save never threw', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: ENDED })
    const { handlers, rollback, markAnswerState } = setup()
    await handlers.handleSelectAnswer('b')
    await vi.advanceTimersByTimeAsync(20000)
    expect(rollback).toHaveBeenCalledWith(Q1)
    expect(markAnswerState).toHaveBeenCalledWith(
      Q1,
      expect.objectContaining({ kind: 'refused', reason: ENDED }),
    )
  })
})
