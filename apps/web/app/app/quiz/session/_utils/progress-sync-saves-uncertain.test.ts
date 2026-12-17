import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFire } = vi.hoisted(() => ({ mockFire: vi.fn() }))

vi.mock('./progress-save', async (orig) => ({
  ...(await orig<typeof import('./progress-save')>()),
  fireProgressSave: (...a: unknown[]) => mockFire(...a),
}))

import * as sync from './progress-sync-saves'
import { _resetQuizDeviceId } from './quiz-device-id'
import {
  _resetUnsavedAnswers,
  markAnswerUncertain,
  settleAnswerSend,
  trackAnswerSend,
} from './unsaved-answers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const ENDED = 'This session has already ended.'

beforeEach(() => {
  vi.resetAllMocks()
  _resetQuizDeviceId()
  _resetUnsavedAnswers()
})

/** A save the server refused cleanly (no throw in this call). */
function cleanRefusal() {
  mockFire.mockImplementation(async (opts: { onMappedError: (m: string) => void }) => {
    opts.onMappedError(ENDED)
    return 'rejected'
  })
}

describe('sendAnswerSave — an earlier send of the question threw', () => {
  it('(v) a clean refusal with the inherited flag is unknown, not refused', async () => {
    const draft = { selectedOptionId: 'opt-b' }
    // An earlier send of this question threw; this send inherits the flag through trackAnswerSend.
    const earlier = { sessionId: SESSION, questionId: Q1, input: { old: true } }
    trackAnswerSend(earlier)
    markAnswerUncertain(earlier)
    cleanRefusal()
    const onUnknown = vi.fn()
    const onRefused = vi.fn()
    const outcome = await sync.sendAnswerSave({
      sessionId: SESSION,
      questionId: Q1,
      draft,
      startedAt: Date.now(),
      onSuccess: vi.fn(),
      onMappedError: vi.fn(),
      onRefused,
      onUnknown,
    })
    expect(outcome).toBeUndefined()
    expect(onUnknown).toHaveBeenCalledWith(ENDED)
    expect(onRefused).not.toHaveBeenCalled()
  })
})

describe('resendUnsavedAnswers — an earlier send of the question threw', () => {
  it('(ii) track, markUncertain, settle(failed), clean refusal on resend is unknown, not rejected', async () => {
    const input = { sessionId: SESSION, questionId: Q1, selectedOptionId: 'opt-b' }
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input })
    markAnswerUncertain({ sessionId: SESSION, questionId: Q1, input })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
    cleanRefusal()
    const onUnknown = vi.fn()
    const onRejected = vi.fn()
    await sync.resendUnsavedAnswers({
      sessionId: SESSION,
      onMappedError: vi.fn(),
      onRejected,
      onUnknown,
    })
    expect(onUnknown).toHaveBeenCalledWith(Q1, ENDED)
    expect(onRejected).not.toHaveBeenCalled()
  })
})
