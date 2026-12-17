import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRouter } from '@/lib/test-support/mock-router'
import type { DraftAnswer } from '../../types'

const { mockSaveAnswer, mockClassify, mockHandleSubmitSession } = vi.hoisted(() => ({
  mockSaveAnswer: vi.fn(),
  mockClassify: vi.fn(),
  mockHandleSubmitSession: vi.fn(),
}))

vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (...a: unknown[]) => mockSaveAnswer(...a),
  saveQuizPosition: vi.fn(),
}))
vi.mock('../_utils/classify-failure', () => ({
  classifyFailure: (...a: unknown[]) => mockClassify(...a),
}))
vi.mock('./quiz-submit', () => ({
  handleSubmitSession: (...a: unknown[]) => mockHandleSubmitSession(...a),
  handleSaveSession: vi.fn(),
  handleDiscardSession: vi.fn(),
}))

import { _resetConnectionState, getConnectionStatus } from '../_utils/connection-state'
import { resendAcceptedAnswer, sendAnswerSave } from '../_utils/progress-sync-saves'
import { _resetRefusedSave, skipRefusedSave } from '../_utils/refused-save'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import {
  _resetUnsavedAnswers,
  failedAnswers,
  isAnswerUncertain,
  releaseSkippedAnswer,
  whenAnswersSettled,
} from '../_utils/unsaved-answers'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { buildExamAnswerHandlers } from './exam-answer-handlers'
import { buildHandleSubmit } from './quiz-submit-handlers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000012'
const UNSAVED = 'Some answers have not saved yet. Check your connection and try again.'

let onScreen = Q1

function setup() {
  const rollback = vi.fn((): DraftAnswer | undefined => ({
    selectedOptionId: 'a',
    responseTimeMs: 5,
  }))
  const handlers = buildExamAnswerHandlers({
    recordAnswer: () => true,
    getQuestionId: () => onScreen,
    rollback,
    markSaved: vi.fn(),
    markSaving: vi.fn(),
    clearSaving: vi.fn(),
    markAnswerState: vi.fn(),
    getAnswer: vi.fn(),
    getAccepted: vi.fn(),
    onRecorded: (draft) =>
      sendAnswerSave({
        sessionId: SESSION,
        questionId: Q1,
        draft,
        startedAt: Date.now(),
        onSuccess: vi.fn(),
        onMappedError: vi.fn(),
      }),
    release: (questionId) => releaseSkippedAnswer(SESSION, questionId),
    isUncertain: (questionId) => isAnswerUncertain(SESSION, questionId),
    resendAccepted: (questionId, draft) =>
      resendAcceptedAnswer({
        sessionId: SESSION,
        questionId,
        draft,
        onSaved: vi.fn(),
        onMappedError: vi.fn(),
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
    onRejected: handlers.onRejected,
    onSkipped: handlers.onSkipped,
  }
  return { handlers, deps, rollback }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  mockClassify.mockResolvedValue('server')
  mockHandleSubmitSession.mockResolvedValue(undefined)
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetUnsavedAnswers()
  onScreen = Q1
})

afterEach(() => {
  vi.useRealTimers()
})

async function pressFinish(deps: ReturnType<typeof setup>['deps']) {
  const finish = buildHandleSubmit(deps)()
  await vi.advanceTimersByTimeAsync(10)
  await finish
}

async function changeThenSkip(handlers: ReturnType<typeof setup>['handlers']) {
  await handlers.handleSelectAnswer('b')
  await vi.advanceTimersByTimeAsync(6000)
  onScreen = Q2
  skipRefusedSave()
  await vi.advanceTimersByTimeAsync(0)
}

describe('a changed answer the student continued without', () => {
  it('sends the stored answer again for the changed question, not the one on screen', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: 'Could not save progress' })
    const { handlers, rollback } = setup()
    await changeThenSkip(handlers)
    expect(rollback).toHaveBeenCalledWith(Q1)
    const last = mockSaveAnswer.mock.calls.at(-1)?.[0]
    expect(last).toMatchObject({
      questionId: Q1,
      answer: { selectedOptionId: 'a' },
      timeSpentMs: 0,
    })
    expect(mockSaveAnswer.mock.calls.every(([i]) => i.questionId === Q1)).toBe(true)
  })

  it('sends the stored answer once more, then Finish goes ahead without the unsaved message', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: 'Could not save progress' })
    const { handlers, deps } = setup()
    await changeThenSkip(handlers)
    const before = mockSaveAnswer.mock.calls.length
    expect(failedAnswers(SESSION)).toMatchObject([{ questionId: Q1, accepted: true }])

    await pressFinish(deps)

    expect(mockSaveAnswer.mock.calls.length).toBe(before + 1)
    expect(getConnectionStatus()).not.toBe('save-failed')
    expect(deps.setError).not.toHaveBeenCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('lets Finish submit once the stored answer lands again', async () => {
    mockSaveAnswer
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValue({ success: true })
    const { handlers, deps } = setup()
    await changeThenSkip(handlers)

    await pressFinish(deps)

    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
    await expect(whenAnswersSettled(SESSION)).resolves.toBeUndefined()
  })
})
