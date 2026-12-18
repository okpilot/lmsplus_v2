import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFire } = vi.hoisted(() => ({ mockFire: vi.fn() }))

vi.mock('./progress-save', async (orig) => ({
  ...(await orig<typeof import('./progress-save')>()),
  fireProgressSave: (...a: unknown[]) => mockFire(...a),
}))

import { resendAcceptedAnswer, resendUnsavedAnswers, sendAnswerSave } from './progress-sync-saves'
import { _resetQuizDeviceId } from './quiz-device-id'
import {
  _resetUnsavedAnswers,
  failedAnswers,
  releaseSkippedAnswer,
  whenAnswersSettled,
} from './unsaved-answers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'

beforeEach(() => {
  vi.resetAllMocks()
  _resetQuizDeviceId()
  _resetUnsavedAnswers()
})

const send = () =>
  sendAnswerSave({
    sessionId: SESSION,
    questionId: Q1,
    draft: { selectedOptionId: 'b' },
    startedAt: Date.now(),
    onSuccess: vi.fn(),
    onMappedError: vi.fn(),
  })

describe('a skipped answer send', () => {
  it('stays pending, not failed, until it is released', async () => {
    mockFire.mockResolvedValue('skipped')
    await expect(send()).resolves.toMatchObject({ outcome: 'skipped' })
    expect(failedAnswers(SESSION)).toEqual([])
    let done = false
    const waiting = whenAnswersSettled(SESSION).then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    releaseSkippedAnswer(SESSION, Q1)
    await waiting
    expect(done).toBe(true)
  })
})

describe('a sent-again stored answer', () => {
  it('stays a failed accepted entry when the send fails, and is sent again without the prompt', async () => {
    mockFire.mockResolvedValue('failed')
    await expect(
      resendAcceptedAnswer({
        sessionId: SESSION,
        questionId: Q1,
        draft: { selectedOptionId: 'a' },
        onSuccess: vi.fn(),
        onMappedError: vi.fn(),
      }),
    ).resolves.toMatchObject({ outcome: 'failed' })
    expect(failedAnswers(SESSION)).toMatchObject([{ questionId: Q1, accepted: true }])

    mockFire.mockResolvedValue('failed')
    await resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn() })
    expect(failedAnswers(SESSION)).toMatchObject([{ questionId: Q1, accepted: true }])
    expect(mockFire.mock.calls[1]?.[0].interactive).toBe(false)
  })

  it('reports saved and leaves nothing failed when the send lands', async () => {
    mockFire.mockResolvedValue('saved')
    const onSuccess = vi.fn()
    await resendAcceptedAnswer({
      sessionId: SESSION,
      questionId: Q1,
      draft: { selectedOptionId: 'a' },
      onSuccess,
      onMappedError: vi.fn(),
    })
    mockFire.mock.calls[0]?.[0].onSuccess()
    expect(onSuccess).toHaveBeenCalledOnce()
    expect(failedAnswers(SESSION)).toEqual([])
  })
})
