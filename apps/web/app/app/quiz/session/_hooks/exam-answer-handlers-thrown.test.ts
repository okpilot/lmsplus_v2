import { act } from '@testing-library/react'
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

import { Q1, SESSION, setupExam } from '@/lib/test-support/exam-answer-harness'
import { _resetConnectionState } from '../_utils/connection-state'
import { sendAnswerSave } from '../_utils/progress-sync-saves'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { _resetUnsavedAnswers, blockingAnswers } from '../_utils/unsaved-answers'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { buildHandleSubmit } from './quiz-submit-handlers'

const ENDED = 'This session has already ended.'

function setup(initial?: Record<string, { selectedOptionId: string; responseTimeMs: number }>) {
  const t = setupExam({
    initial,
    onRecorded: (draft, hooks) =>
      sendAnswerSave({
        sessionId: SESSION,
        questionId: Q1,
        draft,
        startedAt: Date.now(),
        onSuccess: vi.fn(),
        onMappedError: vi.fn(),
        ...hooks,
      }),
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
    unknownIds: () => t.b().unknownIds(),
    hasUncertain: (q: string) => t.b().hasUncertain(q),
    onEnd: t.handlers.onEnd,
    onSkipped: t.handlers.onSkipped,
  }
  /** Answers `b` and lets every try and retry run. */
  const answerB = () =>
    act(async () => {
      await t.handlers.handleSelectAnswer('b')
      await vi.advanceTimersByTimeAsync(20000)
    })
  return { ...t, deps, answerB }
}

beforeEach(() => {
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
  it('keeps the answer on screen unmarked, and clears the saving state', async () => {
    throwThenEnded()
    const t = setup()
    await t.answerB()
    expect(mockSaveAnswer).toHaveBeenCalledTimes(2)
    expect(t.b().answers.get(Q1)?.selectedOptionId).toBe('b')
    expect(t.b().savedIds.has(Q1)).toBe(false)
    expect(t.clearSaving).toHaveBeenCalledWith(Q1)
    expect(blockingAnswers(SESSION)).toEqual([])
  })

  it('A4: marks the question unknown with the reason and both answers, not refused, and reads back once', async () => {
    throwThenEnded()
    const t = setup()
    await t.answerB()
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'unknown',
      acknowledged: undefined,
      uncertain: [{ id: 'b' }],
      reason: ENDED,
    })
    expect(t.readBack).toHaveBeenCalledTimes(1)
  })

  it('A4: keeps the id of the answer the server stored last as the earlier answer', async () => {
    throwThenEnded()
    const t = setup({ [Q1]: { selectedOptionId: 'a', responseTimeMs: 1 } })
    act(() => t.b().startChange())
    await t.answerB()
    expect(t.b().answerStates.get(Q1)).toEqual(
      expect.objectContaining({
        kind: 'unknown',
        acknowledged: { id: 'a' },
        uncertain: [{ id: 'b' }],
      }),
    )
  })

  it('A4: marks it unknown with no reason when the retry was refused with no message', async () => {
    mockSaveAnswer
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ success: false, error: 'Invalid input' })
    const t = setup()
    await t.answerB()
    expect(t.b().answerStates.get(Q1)).toEqual(expect.objectContaining({ kind: 'unknown' }))
  })

  it('does not stop the timer submit', async () => {
    throwThenEnded()
    const t = setup()
    await t.answerB()
    const submit = buildHandleSubmit(t.deps)()
    await vi.advanceTimersByTimeAsync(10)
    await submit
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('still puts the stored answer back when the save never threw', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: ENDED })
    const t = setup()
    await t.answerB()
    expect(t.b().answers.has(Q1)).toBe(false)
    expect(t.b().answerStates.get(Q1)).toEqual(
      expect.objectContaining({ kind: 'refused', reason: ENDED }),
    )
    expect(t.readBack).not.toHaveBeenCalled()
  })
})
