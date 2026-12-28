import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSaveAnswer, mockSavePosition, mockClassify } = vi.hoisted(() => ({
  mockSaveAnswer: vi.fn(),
  mockSavePosition: vi.fn(),
  mockClassify: vi.fn(),
}))

vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (...a: unknown[]) => mockSaveAnswer(...a),
  saveQuizPosition: (...a: unknown[]) => mockSavePosition(...a),
}))
vi.mock('./classify-failure', () => ({
  classifyFailure: (...a: unknown[]) => mockClassify(...a),
}))

import { SIGN_IN } from '../../actions/progress-error-messages'
import { _resetConnectionState, getConnectionStatus } from './connection-state'
import { fireProgressSave } from './progress-save'
import { BACKOFF_MS } from './retry-wait'
import { _resetSessionTakeover } from './session-takeover'
import { _resetWithReconnect } from './with-reconnect'

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('fireProgressSave while the network is down', () => {
  it('resends the position save after reconnecting and then reports success', async () => {
    mockClassify.mockResolvedValue('offline')
    mockSavePosition.mockRejectedValueOnce(new TypeError('fetch failed'))
    mockSavePosition.mockResolvedValue({ success: true })
    const settled = vi.fn()
    const save = fireProgressSave({
      kind: 'position',
      sessionId: 's',
      input: { currentIndex: 2 },
    })
    void save.then(settled)
    await vi.advanceTimersByTimeAsync(0)
    expect(getConnectionStatus()).toBe('offline')
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(BACKOFF_MS[0] ?? 0)
    expect(mockSavePosition).toHaveBeenCalledTimes(2)
    await expect(save).resolves.toEqual({ outcome: 'saved' })
  })

  it('gives no message for the page behind the dialog when the sign-in expired', async () => {
    mockClassify.mockResolvedValue('signed-out')
    mockSaveAnswer.mockResolvedValue({ success: false, error: SIGN_IN })
    const save = fireProgressSave({
      kind: 'answer',
      sessionId: 's',
      input: {},
    })
    await vi.advanceTimersByTimeAsync(0)
    await expect(save).resolves.toEqual({ outcome: 'refused', final: false })
    expect(getConnectionStatus()).toBe('signed-out')
  })

  it('gives the sign-in message when the browser still has a valid session', async () => {
    mockClassify.mockResolvedValue('server')
    mockSaveAnswer.mockResolvedValue({ success: false, error: SIGN_IN })
    const save = fireProgressSave({
      kind: 'answer',
      sessionId: 's',
      input: {},
    })
    await vi.advanceTimersByTimeAsync(0)
    await expect(save).resolves.toEqual({ outcome: 'refused', message: SIGN_IN, final: false })
    expect(getConnectionStatus()).toBe('ok')
  })
})
