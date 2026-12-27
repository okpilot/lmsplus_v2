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

import { _resetConnectionState, getConnectionStatus } from './connection-state'
import { fireProgressSave } from './progress-save'
import { _resetRefusedSave, retryRefusedSave, skipRefusedSave } from './refused-save'
import { _resetSessionTakeover } from './session-takeover'
import { _resetWithReconnect } from './with-reconnect'

const BAD_ANSWER = 'This answer could not be saved. Please review it and try again.'

beforeEach(() => {
  vi.resetAllMocks()
  mockClassify.mockResolvedValue('server')
  _resetConnectionState()
  _resetWithReconnect()
  _resetRefusedSave()
  _resetSessionTakeover()
})

afterEach(() => vi.useRealTimers())

describe('fireProgressSave with a refused save', () => {
  it('gives the reason of a refused answer without blocking the quiz', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: BAD_ANSWER })
    const outcome = await fireProgressSave({ kind: 'answer', sessionId: 's', input: {} })
    expect(outcome).toEqual({ outcome: 'refused', message: BAD_ANSWER })
    expect(mockSaveAnswer).toHaveBeenCalledTimes(1)
    expect(getConnectionStatus()).not.toBe('save-failed')
  })

  it('holds an answer save with unmapped refusal copy until the student chooses', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockSaveAnswer.mockResolvedValue({ success: false, error: 'Could not save progress' })
    const pending = fireProgressSave({ kind: 'answer', sessionId: 's', input: {} })
    await vi.advanceTimersByTimeAsync(6000)
    expect(getConnectionStatus()).toBe('save-failed')
    skipRefusedSave()
    await expect(pending).resolves.toEqual({ outcome: 'refused' })
  })

  it('resends the answer when the student chooses Try again', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockSaveAnswer
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValue({ success: true })
    const pending = fireProgressSave({ kind: 'answer', sessionId: 's', input: { a: 1 } })
    await vi.advanceTimersByTimeAsync(6000)
    retryRefusedSave()
    await vi.advanceTimersByTimeAsync(0)
    expect(mockSaveAnswer).toHaveBeenCalledTimes(4)
    await expect(pending).resolves.toEqual({ outcome: 'saved' })
    expect(getConnectionStatus()).not.toBe('save-failed')
    vi.useRealTimers()
  })

  it('treats an answer save that keeps throwing as settled once the student continues without it', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockSaveAnswer.mockRejectedValue(new Error('server blew up'))
    const pending = fireProgressSave({ kind: 'answer', sessionId: 's', input: {} })
    await vi.advanceTimersByTimeAsync(6000)
    expect(getConnectionStatus()).toBe('save-failed')
    skipRefusedSave()
    await expect(pending).resolves.toEqual({ outcome: 'refused' })
    expect(mockSaveAnswer).toHaveBeenCalledTimes(3)
    vi.useRealTimers()
  })

  it('saves the answer when a throwing save succeeds after Try again', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockSaveAnswer
      .mockRejectedValueOnce(new Error('x'))
      .mockRejectedValueOnce(new Error('x'))
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue({ success: true })
    const pending = fireProgressSave({ kind: 'answer', sessionId: 's', input: {} })
    await vi.advanceTimersByTimeAsync(6000)
    retryRefusedSave()
    await expect(pending).resolves.toEqual({ outcome: 'saved' })
    vi.useRealTimers()
  })

  it('does not hold a position save the server refuses', async () => {
    mockSavePosition.mockResolvedValue({ success: false, error: BAD_ANSWER })
    const outcome = await fireProgressSave({ kind: 'position', sessionId: 's', input: {} })
    expect(getConnectionStatus()).not.toBe('save-failed')
    expect(outcome).toEqual({ outcome: 'refused', message: BAD_ANSWER })
  })
})
