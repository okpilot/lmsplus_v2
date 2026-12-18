import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRouter } from '@/lib/test-support/mock-router'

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

import type { Draft } from '../_utils/answer-model'
import { _resetConnectionState, getConnectionStatus } from '../_utils/connection-state'
import { resendAcceptedAnswer, sendAnswerSave } from '../_utils/progress-sync-saves'
import { _resetRefusedSave, skipRefusedSave } from '../_utils/refused-save'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import {
  _resetUnsavedAnswers,
  failedAnswers,
  isAcceptedSend,
  releaseSkippedAnswer,
  whenAnswersSettled,
} from '../_utils/unsaved-answers'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { buildExamAnswerHandlers } from './exam-answer-handlers'
import { buildHandleSubmit } from './quiz-submit-handlers'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000012'
const UNSAVED = 'Some answers have not saved yet. Check your connection and try again.'

let onScreen = Q1

/** The real buffer and model, with the real send layer under a mocked server. */
function setup() {
  const hook = renderHook(() =>
    useExamAnswerBuffer({
      sessionId: SESSION,
      getQuestionId: () => onScreen,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: { [Q1]: { selectedOptionId: 'a', responseTimeMs: 5 } },
    }),
  )
  const buffer = () => hook.result.current
  const { dispatch } = buffer()
  const handlers = buildExamAnswerHandlers({
    recordAnswer: (draft) => buffer().recordAnswer(draft),
    getQuestionId: () => onScreen,
    dispatch,
    markSaving: (q) => buffer().markSaving(q),
    clearSaving: (q) => buffer().clearSaving(q),
    onRecorded: (draft, hooks) =>
      sendAnswerSave({
        ...hooks,
        sessionId: SESSION,
        questionId: Q1,
        draft,
        startedAt: Date.now(),
        onSuccess: vi.fn(),
        onMappedError: vi.fn(),
      }),
    release: (questionId) => releaseSkippedAnswer(SESSION, questionId),
    resendAccepted: (questionId, draft, hooks) =>
      resendAcceptedAnswer({
        ...hooks,
        sessionId: SESSION,
        questionId,
        draft,
        onSuccess: vi.fn(),
        onMappedError: vi.fn(),
      }),
    readBack: () => Promise.resolve(),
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
    unknownIds: () => buffer().unknownIds(),
    hasUncertain: (q: string) => buffer().hasUncertain(q),
    // The hooks the Finish re-send reports to: the same ones the exam pipeline wires.
    onSent: (q: string, draft: Draft, seq: number) => {
      dispatch(q, { type: 'sent', draft, seq, pin: isAcceptedSend(SESSION, q) })
    },
    onThrown: (q: string, seq: number) => {
      dispatch(q, { type: 'thrown', seq })
    },
    onEnd: handlers.onEnd,
    onSkipped: handlers.onSkipped,
  }
  return { handlers, deps, buffer }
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

const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

async function pressFinish(deps: ReturnType<typeof setup>['deps']) {
  const finish = buildHandleSubmit(deps)()
  await tick(10)
  await finish
}

async function changeThenSkip(s: ReturnType<typeof setup>) {
  await act(async () => s.buffer().startChange())
  await act(async () => void (await s.handlers.handleSelectAnswer('b')))
  await tick(6000)
  onScreen = Q2
  skipRefusedSave()
  await tick(0)
}

describe('a changed answer the student continued without', () => {
  it('sends the stored answer again for the changed question, not the one on screen', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: 'Could not save progress' })
    const s = setup()
    await changeThenSkip(s)
    const model = s.buffer().getModel(Q1)
    expect(model?.screen?.selectedOptionId).toBe('a')
    expect(model?.state).toMatchObject({ kind: 'continued', newId: 'b', oldId: 'a' })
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
    const { handlers, deps, buffer } = setup()
    await changeThenSkip({ handlers, deps, buffer })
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
    const s = setup()
    await changeThenSkip(s)

    await pressFinish(s.deps)

    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
    await expect(whenAnswersSettled(SESSION)).resolves.toBeUndefined()
  })
})
