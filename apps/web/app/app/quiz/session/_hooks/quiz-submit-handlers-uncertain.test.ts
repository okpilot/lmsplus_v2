import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerInput } from '@/lib/test-support/answer-input'
import { createMockRouter } from '@/lib/test-support/mock-router'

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

import type { Draft } from '../_utils/answer-model'
import { _resetConnectionState, getConnectionStatus } from '../_utils/connection-state'
import { resendAcceptedAnswer, sendAnswerSave } from '../_utils/progress-sync-saves'
import { _resetRefusedSave, skipRefusedSave } from '../_utils/refused-save'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import {
  _resetUnsavedAnswers,
  isAcceptedSend,
  releaseSkippedAnswer,
  settleAnswerSend,
  trackAnswerSend,
} from '../_utils/unsaved-answers'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { buildExamAnswerHandlers } from './exam-answer-handlers'
import { buildHandleSave, buildHandleSubmit } from './quiz-submit-handlers'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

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

/** The real buffer and model, with the real send layer under a mocked server. `seeded`: A is stored. */
function setup(seeded = true) {
  const hook = renderHook(() =>
    useExamAnswerBuffer({
      sessionId: SESSION,
      getQuestionId: () => onScreen,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: seeded ? { [Q1]: { selectedOptionId: 'a', responseTimeMs: 5 } } : undefined,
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

async function pressFinish(deps: ReturnType<typeof setup>['deps'], opts?: { timeExpired: true }) {
  const finish = buildHandleSubmit(deps)(opts)
  await tick(10)
  return finish
}

async function changeThenSkip(s: ReturnType<typeof setup>) {
  await act(async () => s.buffer().startChange())
  await act(async () => void (await s.handlers.handleSelectAnswer('b')))
  await tick(6000)
  onScreen = Q2
  skipRefusedSave()
  await tick(0)
}

/** A failed save of B left in the ledger, as a hold that ended without the student leaves it. */
function seedFailedB() {
  const input = answerInput({
    sessionId: SESSION,
    questionId: Q1,
    answer: { selectedOptionId: 'b' },
    seq: 5,
  })
  trackAnswerSend({ sessionId: SESSION, questionId: Q1, input })
  settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
}

describe('Finish after a save that threw may have replaced the stored answer', () => {
  it('stops while the stored answer cannot be sent again, then goes on once it lands', async () => {
    let aLands = false
    serverStores(() => Promise.resolve(aLands ? { success: true } : TRANSIENT))
    const s = setup()
    await changeThenSkip(s)

    await pressFinish(s.deps)
    expect(s.deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()

    await pressFinish(s.deps)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()

    aLands = true
    await pressFinish(s.deps)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('stops when the save threw and its retry was refused, and the student continued without it', async () => {
    let calls = 0
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () => (++calls === 1 ? Promise.reject(new Error('x')) : Promise.resolve(TRANSIENT)),
    )
    const s = setup()
    await changeThenSkip(s)

    await pressFinish(s.deps)

    expect(s.deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('goes on when only a re-send of the stored answer threw, not a save of the changed one', async () => {
    let aCalls = 0
    serverStores(
      () => (++aCalls === 1 ? Promise.reject(new Error('x')) : Promise.resolve(TRANSIENT)),
      () => Promise.resolve(TRANSIENT),
    )
    const s = setup()
    await act(async () => s.buffer().startChange())
    await act(async () => void (await s.handlers.handleSelectAnswer('b')))
    await tick(6000)
    onScreen = Q2
    skipRefusedSave()
    await tick(0)
    expect(
      s
        .buffer()
        .getModel(Q1)
        ?.sends.some((x) => x.threw && x.pin),
    ).toBe(true)

    await pressFinish(s.deps)

    expect(s.deps.setError).not.toHaveBeenCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('goes on when the save was only refused and never threw', async () => {
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () => Promise.resolve(TRANSIENT),
    )
    const s = setup()
    await changeThenSkip(s)

    await pressFinish(s.deps)

    expect(s.deps.setError).not.toHaveBeenCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('stops with the server message when the server refuses the re-send for good, then the next press goes on', async () => {
    let aAnswer: unknown = TRANSIENT
    serverStores(() => Promise.resolve(aAnswer))
    const s = setup()
    await changeThenSkip(s)
    aAnswer = { success: false, error: ENDED }

    await pressFinish(s.deps)
    expect(s.deps.setError).toHaveBeenLastCalledWith(ENDED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()

    await pressFinish(s.deps)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('stops Save for Later the same way', async () => {
    serverStores(() => Promise.resolve(TRANSIENT))
    const s = setup()
    await changeThenSkip(s)

    const save = buildHandleSave(s.deps)()
    await tick(10)
    await save

    expect(s.deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
  })

  it('lists the question instead of submitting when the re-send of a failed first save threw and the student continued without it, then the next press submits', async () => {
    seedFailedB()
    serverStores(() => Promise.resolve(TRANSIENT))
    const s = setup(false)

    const finish = buildHandleSubmit(s.deps)()
    await tick(6000)
    skipRefusedSave()
    await tick(10)

    expect(await finish).toBe('listed')
    expect(s.deps.setError).not.toHaveBeenCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
    expect(s.buffer().getModel(Q1)?.state?.kind).toBe('unknown')

    await pressFinish(s.deps)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })
})

describe('A5: the timer submit never stops on a message from the server', () => {
  it('stops the student own press, and the timer press goes on, after a refused re-send', async () => {
    let aAnswer: unknown = TRANSIENT
    serverStores(() => Promise.resolve(aAnswer))
    const s = setup()
    await changeThenSkip(s)
    aAnswer = { success: false, error: ENDED }

    await pressFinish(s.deps, { timeExpired: true })

    expect(s.deps.setError).not.toHaveBeenCalledWith(ENDED)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('completes when the timer re-send throws: no hold, no retry, one call', async () => {
    seedFailedB()
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () => Promise.reject(new Error('x')),
    )
    const s = setup()

    const finish = buildHandleSubmit(s.deps)({ timeExpired: true })
    await tick(20000)
    await finish

    expect(mockSaveAnswer).toHaveBeenCalledTimes(1)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('the timer re-send never opens the hold', async () => {
    seedFailedB()
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () => Promise.reject(new Error('x')),
    )
    const s = setup()

    const finish = buildHandleSubmit(s.deps)({ timeExpired: true })
    await tick(20000)
    await finish

    expect(getConnectionStatus()).not.toBe('save-failed')
  })

  it('without the timer, the same refusal still stops the press with the message', async () => {
    seedFailedB()
    serverStores(
      () => Promise.resolve(TRANSIENT),
      () => Promise.resolve({ success: false, error: ENDED }),
    )
    const s = setup()

    await pressFinish(s.deps)

    expect(s.deps.setError).toHaveBeenLastCalledWith(ENDED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })
})
