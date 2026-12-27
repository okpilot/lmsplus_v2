import { beforeEach, describe, expect, it, vi } from 'vitest'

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
import { _resetRefusedSave } from './refused-save'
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

describe('fireProgressSave with a refused save', () => {
  it('gives the reason of a refused answer without blocking the quiz', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: BAD_ANSWER })
    const outcome = await fireProgressSave({ kind: 'answer', sessionId: 's', input: {} })
    expect(outcome).toEqual({ outcome: 'refused', message: BAD_ANSWER, final: true })
    expect(mockSaveAnswer).toHaveBeenCalledTimes(1)
    expect(getConnectionStatus()).toBe('ok')
  })

  it('does not hold a position save the server refuses', async () => {
    mockSavePosition.mockResolvedValue({ success: false, error: BAD_ANSWER })
    const outcome = await fireProgressSave({ kind: 'position', sessionId: 's', input: {} })
    expect(getConnectionStatus()).toBe('ok')
    expect(outcome).toEqual({ outcome: 'refused', message: BAD_ANSWER, final: true })
  })
})
