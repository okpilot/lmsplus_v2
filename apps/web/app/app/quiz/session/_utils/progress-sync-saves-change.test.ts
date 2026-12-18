import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFire } = vi.hoisted(() => ({ mockFire: vi.fn() }))

vi.mock('./progress-save', async (orig) => ({
  ...(await orig<typeof import('./progress-save')>()),
  fireProgressSave: (...a: unknown[]) => mockFire(...a),
}))

import { answerInput } from '@/lib/test-support/answer-input'
import * as sync from './progress-sync-saves'
import { _resetQuizDeviceId } from './quiz-device-id'
import { _resetUnsavedAnswers, settleAnswerSend, trackAnswerSend } from './unsaved-answers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000012'

beforeEach(() => {
  vi.resetAllMocks()
  _resetQuizDeviceId()
  _resetUnsavedAnswers()
})

describe('resendAcceptedAnswer', () => {
  it('names the given question, sends time 0 and holds no refused-save prompt', async () => {
    mockFire.mockResolvedValue('saved')
    await sync.resendAcceptedAnswer({
      sessionId: SESSION,
      questionId: Q1,
      draft: { selectedOptionId: 'opt-a' },
      onSuccess: vi.fn(),
      onMappedError: vi.fn(),
    })
    const call = mockFire.mock.calls[0]?.[0]
    expect(call.interactive).toBe(false)
    expect(call.input).toMatchObject({
      sessionId: SESSION,
      questionId: Q1,
      timeSpentMs: 0,
      answer: { selectedOptionId: 'opt-a' },
    })
  })
})

describe('resendUnsavedAnswers — accepted entries', () => {
  it('sends an accepted entry without the interactive hold and reports it saved', async () => {
    const input = answerInput({ questionId: Q2, answer: { selectedOptionId: 'opt-a' } })
    trackAnswerSend({ sessionId: SESSION, questionId: Q2, input, accepted: true })
    settleAnswerSend({ sessionId: SESSION, questionId: Q2, input, settled: false })
    mockFire.mockResolvedValue('saved')
    const onEnd = vi.fn()
    await sync.resendUnsavedAnswers({
      sessionId: SESSION,
      onMappedError: vi.fn(),
      onEnd,
      onSkipped: vi.fn(async () => undefined),
    })
    expect(mockFire.mock.calls[0]?.[0].interactive).toBe(false)
    expect(onEnd).toHaveBeenCalledWith(Q2, { outcome: 'saved', seq: input.seq })
  })

  it('sends a re-send with no hold when the timer ended, and a plain failed entry with it otherwise', async () => {
    const input = answerInput({ questionId: Q1, answer: { selectedOptionId: 'opt-a' } })
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
    mockFire.mockResolvedValue('failed')
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn() })
    expect(mockFire.mock.calls[0]?.[0].interactive).toBe(true)
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), noHold: true })
    expect(mockFire.mock.calls[1]?.[0].interactive).toBe(false)
  })

  it('treats a skipped re-send of a changed answer through onSkipped', async () => {
    const input = answerInput({ questionId: Q1, answer: { selectedOptionId: 'opt-b' } })
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
    mockFire.mockResolvedValue('skipped')
    const onSkipped = vi.fn(async () => undefined)
    const onEnd = vi.fn()
    await sync.resendUnsavedAnswers({
      sessionId: SESSION,
      onMappedError: vi.fn(),
      onEnd,
      onSkipped,
    })
    expect(onSkipped).toHaveBeenCalledWith(Q1, input.seq)
    expect(onEnd).not.toHaveBeenCalled()
  })
})
