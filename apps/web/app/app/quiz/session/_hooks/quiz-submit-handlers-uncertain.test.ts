import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRouter } from '@/lib/test-support/mock-router'
import type { DraftAnswer } from '../../types'

const { mockSaveAnswer, mockClassify, mockHandleSubmitSession, mockHandleSaveSession } = vi.hoisted(
  () => ({
    mockSaveAnswer: vi.fn(),
    mockClassify: vi.fn(),
    mockHandleSubmitSession: vi.fn(),
    mockHandleSaveSession: vi.fn(),
  }),
)

vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (...a: unknown[]) => mockSaveAnswer(...a),
  saveQuizPosition: vi.fn(),
}))
vi.mock('../_utils/classify-failure', () => ({
  classifyFailure: (...a: unknown[]) => mockClassify(...a),
}))
vi.mock('./quiz-submit', () => ({
  handleSubmitSession: (...a: unknown[]) => mockHandleSubmitSession(...a),
  handleSaveSession: (...a: unknown[]) => mockHandleSaveSession(...a),
  handleDiscardSession: vi.fn(),
}))

import { _resetConnectionState } from '../_utils/connection-state'
import { resendAcceptedAnswer, sendAnswerSave } from '../_utils/progress-sync-saves'
import { _resetRefusedSave, skipRefusedSave } from '../_utils/refused-save'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import {
  _resetUnsavedAnswers,
  isAnswerUncertain,
  releaseSkippedAnswer,
  settleAnswerSend,
  trackAnswerSend,
} from '../_utils/unsaved-answers'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { buildExamAnswerHandlers } from './exam-answer-handlers'
import { buildHandleSave, buildHandleSubmit } from './quiz-submit-handlers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000012'
const UNSAVED = 'Some answers have not saved yet. Check your connection and try again.'
const ENDED = 'This session has already ended.'
const TRANSIENT = { success: false, error: 'Could not save progress' }

let onScreen = Q1

/** Saves of B (the changed answer) throw; saves of A (the stored answer) answer from `forA`. */
function serverStores(
  forA: () => unknown,
  forB: () => unknown = () => Promise.reject(new Error('x')),
) {
  mockSaveAnswer.mockImplementation((input: { answer: { selectedOptionId: string } }) =>
    input.answer.selectedOptionId === 'b' ? forB() : forA(),
  )
}

function setup() {
  const handlers = buildExamAnswerHandlers({
    recordAnswer: () => true,
    getQuestionId: () => onScreen,
    rollback: () => ({ selectedOptionId: 'a', responseTimeMs: 5 }) as DraftAnswer,
    markSaved: vi.fn(),
    markSaving: vi.fn(),
    clearSaving: vi.fn(),
    markAnswerState: vi.fn(),
    getAnswer: vi.fn(),
    getAccepted: () => ({ selectedOptionId: 'a', responseTimeMs: 5 }) as DraftAnswer,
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
    onUnknown: handlers.onUnknown,
  }
  return { handlers, deps }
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

describe('Finish after a save that threw may have replaced the stored answer', () => {
  it('stops while the stored answer cannot be sent again, then goes on once it lands', async () => {
    let aLands = false
    serverStores(() => Promise.resolve(aLands ? { success: true } : TRANSIENT))
    const { handlers, deps } = setup()
    await changeThenSkip(handlers)

    await pressFinish(deps)
    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()

    await pressFinish(deps)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()

    aLands = true
    await pressFinish(deps)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('stops when the save threw and its retry was refused, and the student continued without it', async () => {
    let calls = 0
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () => (++calls === 1 ? Promise.reject(new Error('x')) : Promise.resolve(TRANSIENT)),
    )
    const { handlers, deps } = setup()
    await changeThenSkip(handlers)

    await pressFinish(deps)

    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('goes on when the save was only refused and never threw', async () => {
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () => Promise.resolve(TRANSIENT),
    )
    const { handlers, deps } = setup()
    await changeThenSkip(handlers)

    await pressFinish(deps)

    expect(deps.setError).not.toHaveBeenCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('stops with the server message when the server refuses the re-send for good, then the next press goes on', async () => {
    let aAnswer: unknown = TRANSIENT
    serverStores(() => Promise.resolve(aAnswer))
    const { handlers, deps } = setup()
    await changeThenSkip(handlers)
    aAnswer = { success: false, error: ENDED }

    await pressFinish(deps)
    expect(deps.setError).toHaveBeenLastCalledWith(ENDED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()

    await pressFinish(deps)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('stops Save for Later the same way', async () => {
    serverStores(() => Promise.resolve(TRANSIENT))
    const { handlers, deps } = setup()
    await changeThenSkip(handlers)

    const save = buildHandleSave(deps)()
    await vi.advanceTimersByTimeAsync(10)
    await save

    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
  })

  it('stops when the re-send of a failed first save threw and the student continued without it', async () => {
    const input = { questionId: Q1, answer: { selectedOptionId: 'b' } }
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
    serverStores(() => Promise.resolve(TRANSIENT))
    const { deps } = setup()

    const finish = buildHandleSubmit(deps)()
    await vi.advanceTimersByTimeAsync(6000)
    skipRefusedSave()
    await vi.advanceTimersByTimeAsync(10)
    await finish

    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })
})

describe('A5: the timer submit never stops on a message from the server', () => {
  it('stops the student own press, and the timer press goes on, after a refused re-send', async () => {
    let aAnswer: unknown = TRANSIENT
    serverStores(() => Promise.resolve(aAnswer))
    const { handlers, deps } = setup()
    await changeThenSkip(handlers)
    aAnswer = { success: false, error: ENDED }

    const finish = buildHandleSubmit(deps)({ timeExpired: true })
    await vi.advanceTimersByTimeAsync(10)
    await finish

    expect(deps.setError).not.toHaveBeenCalledWith(ENDED)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('completes when the re-send threw and was then refused with a message', async () => {
    const input = { questionId: Q1, answer: { selectedOptionId: 'b' } }
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
    let calls = 0
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () =>
        ++calls === 1
          ? Promise.reject(new Error('x'))
          : Promise.resolve({ success: false, error: ENDED }),
    )
    const { deps } = setup()

    const finish = buildHandleSubmit(deps)({ timeExpired: true })
    await vi.advanceTimersByTimeAsync(20000)
    await finish

    expect(deps.setError).not.toHaveBeenCalledWith(ENDED)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('without the timer, the same refusal still stops the press with the message', async () => {
    const input = { questionId: Q1, answer: { selectedOptionId: 'b' } }
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () => Promise.resolve({ success: false, error: ENDED }),
    )
    const { deps } = setup()

    await pressFinish(deps)

    expect(deps.setError).toHaveBeenLastCalledWith(ENDED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })
})
