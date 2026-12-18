import { beforeEach, describe, expect, it, vi } from 'vitest'
import { answerInput } from '@/lib/test-support/answer-input'
import { PROGRESS_ERROR_MESSAGES } from '../../actions/progress-error-messages'

const { mockFire } = vi.hoisted(() => ({ mockFire: vi.fn() }))

vi.mock('./progress-save', async (orig) => ({
  ...(await orig<typeof import('./progress-save')>()),
  fireProgressSave: (...a: unknown[]) => mockFire(...a),
}))

import * as sync from './progress-sync-saves'
import { _resetQuizDeviceId } from './quiz-device-id'
import { _resetUnsavedAnswers, settleAnswerSend, trackAnswerSend } from './unsaved-answers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const ENDED = PROGRESS_ERROR_MESSAGES.session_ended as string
const NO_QUESTION = PROGRESS_ERROR_MESSAGES.question_not_in_session as string

type FireOpts = { onMappedError: (m: string) => void; onThrown?: () => void }

beforeEach(() => {
  vi.resetAllMocks()
  _resetQuizDeviceId()
  _resetUnsavedAnswers()
})

/** A save the server refused with `reason`; `threw` tries threw first, as a hold retry would. */
function refusal(reason: string, threw = 0) {
  mockFire.mockImplementation(async (opts: FireOpts) => {
    for (let i = 0; i < threw; i++) opts.onThrown?.()
    opts.onMappedError(reason)
    return 'rejected'
  })
}

function send(hooks: sync.SendHooks = {}) {
  return sync.sendAnswerSave({
    sessionId: SESSION,
    questionId: Q1,
    draft: { selectedOptionId: 'opt-b' },
    startedAt: Date.now(),
    onSuccess: vi.fn(),
    onMappedError: vi.fn(),
    ...hooks,
  })
}

describe('sendAnswerSave — a refusal with and without an earlier throw', () => {
  it('a clean refusal resolves rejected with a session-wide refusal and reports no throw', async () => {
    refusal(ENDED)
    const onSent = vi.fn()
    const onThrown = vi.fn()
    const result = await send({ onSent, onThrown })
    expect(result).toEqual({
      outcome: 'rejected',
      seq: onSent.mock.calls[0]?.[0],
      refusal: { reason: ENDED, sameResult: false },
    })
    expect(onThrown).not.toHaveBeenCalled()
  })

  it('a refusal after a throw reports the throw with the seq of the send', async () => {
    refusal(ENDED, 1)
    const onSent = vi.fn()
    const onThrown = vi.fn()
    const result = await send({ onSent, onThrown })
    expect(onThrown).toHaveBeenCalledOnce()
    expect(onThrown).toHaveBeenCalledWith(result?.seq)
    expect(onSent).toHaveBeenCalledWith(result?.seq)
    expect(result?.refusal).toEqual({ reason: ENDED, sameResult: false })
  })

  it('reports every throw of the send, one per try', async () => {
    refusal(ENDED, 2)
    const onThrown = vi.fn()
    await send({ onThrown })
    expect(onThrown).toHaveBeenCalledTimes(2)
  })

  it('marks a refusal that depends only on the input as the same result', async () => {
    refusal(NO_QUESTION, 1)
    const result = await send()
    expect(result?.refusal).toEqual({ reason: NO_QUESTION, sameResult: true })
  })

  it('a send carries no flag of an earlier send of the question', async () => {
    refusal(ENDED, 1)
    const first = await send({ onThrown: vi.fn() })
    refusal(ENDED)
    const onThrown = vi.fn()
    const second = await send({ onThrown })
    expect(second?.seq).not.toBe(first?.seq)
    expect(onThrown).not.toHaveBeenCalled()
  })
})

describe('resendUnsavedAnswers — a refused re-send of a failed answer', () => {
  const failed = answerInput({
    sessionId: SESSION,
    questionId: Q1,
    answer: { selectedOptionId: 'opt-b' },
    seq: 7,
  })

  function failEntry() {
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input: failed })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input: failed, settled: false })
  }

  it('reports the send, then the throw and the refusal, all with the seq of the entry', async () => {
    failEntry()
    refusal(ENDED, 1)
    const onSent = vi.fn()
    const onThrown = vi.fn()
    const onEnd = vi.fn()
    const onSkipped = vi.fn()
    await sync.resendUnsavedAnswers({
      sessionId: SESSION,
      onMappedError: vi.fn(),
      onSent,
      onThrown,
      onEnd,
      onSkipped,
    })
    expect(onSent).toHaveBeenCalledWith(Q1, { selectedOptionId: 'opt-b' }, 7)
    expect(onThrown).toHaveBeenCalledWith(Q1, 7)
    expect(onEnd).toHaveBeenCalledWith(Q1, {
      outcome: 'rejected',
      seq: 7,
      refusal: { reason: ENDED, sameResult: false },
    })
    expect(onSkipped).not.toHaveBeenCalled()
  })

  it('reports a clean refusal with no throw', async () => {
    failEntry()
    refusal(NO_QUESTION)
    const onThrown = vi.fn()
    const onEnd = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onThrown, onEnd })
    expect(onThrown).not.toHaveBeenCalled()
    expect(onEnd).toHaveBeenCalledWith(Q1, {
      outcome: 'rejected',
      seq: 7,
      refusal: { reason: NO_QUESTION, sameResult: true },
    })
  })

  it('sends the entry without a hold after the timer ended', async () => {
    failEntry()
    refusal(ENDED)
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), noHold: true })
    expect(mockFire.mock.calls[0]?.[0]).toMatchObject({ interactive: false })
  })
})
