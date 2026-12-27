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

import {
  INVALID_INPUT,
  PROGRESS_ERROR_MESSAGES,
  SIGN_IN,
} from '../../actions/progress-error-messages'
import { _resetConnectionState } from './connection-state'
import {
  buildAnswerInput,
  buildPositionInput,
  clampTimeSpent,
  fireProgressSave,
} from './progress-save'
import { _resetRefusedSave, retryRefusedSave, skipRefusedSave } from './refused-save'
import { _resetSessionTakeover, markTakenOver } from './session-takeover'
import { _resetWithReconnect } from './with-reconnect'

const MAPPED = 'This session has already ended.'

beforeEach(() => {
  vi.resetAllMocks()
  mockClassify.mockResolvedValue('server')
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
})

describe('clampTimeSpent', () => {
  it.each([
    [-5, 0],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    [1234.9, 1234],
    [999_999_999, 86_400_000],
  ])('turns %s into %s', (input, expected) => {
    expect(clampTimeSpent(input)).toBe(expected)
  })
})

describe('buildAnswerInput', () => {
  const base = { sessionId: 's', deviceId: 'd', questionId: 'q', timeSpentMs: 5000.7, seq: 7 }

  it.each([
    [{ selectedOptionId: 'a' }, { selectedOptionId: 'a' }],
    [{ responseText: '' }, { responseText: '' }],
    [{ blankAnswers: [{ index: 0, text: 'x' }] }, { blankAnswers: [{ index: 0, text: 'x' }] }],
    [{ order: ['1', '2'] }, { order: ['1', '2'] }],
    [{ mapping: [{ zoneId: 'z', labelId: 'l' }] }, { mapping: [{ zoneId: 'z', labelId: 'l' }] }],
  ])('maps the draft %j to its answer payload', (draft, answer) => {
    expect(buildAnswerInput({ ...base, draft })).toEqual({
      sessionId: 's',
      questionId: 'q',
      deviceId: 'd',
      answer,
      timeSpentMs: 5000,
      seq: 7,
    })
  })

  it('returns null for a draft that carries no answer', () => {
    expect(buildAnswerInput({ ...base, draft: {} })).toBeNull()
  })
})

describe('buildPositionInput', () => {
  it('carries the pins as an array and the question being left with a clamped time', () => {
    expect(
      buildPositionInput({
        sessionId: 's',
        deviceId: 'd',
        currentIndex: 2,
        pinnedQuestionIds: new Set(['p1']),
        leaving: { questionId: 'q', timeSpentMs: -1 },
      }),
    ).toEqual({
      sessionId: 's',
      deviceId: 'd',
      currentIndex: 2,
      pinnedQuestionIds: ['p1'],
      leaving: { questionId: 'q', timeSpentMs: 0 },
    })
  })

  it('omits leaving when no question is being left', () => {
    const input = buildPositionInput({
      sessionId: 's',
      deviceId: 'd',
      currentIndex: 0,
      pinnedQuestionIds: [],
    })
    expect(input).not.toHaveProperty('leaving')
  })
})

const fire = (kind: 'answer' | 'position' = 'answer', input: unknown = {}) =>
  fireProgressSave({ kind, sessionId: 's', input })

describe('fireProgressSave', () => {
  it('routes an answer save to saveQuizAnswer and reports saved', async () => {
    mockSaveAnswer.mockResolvedValue({ success: true, stale: false })
    await expect(fire('answer', { a: 1 })).resolves.toEqual({ outcome: 'saved' })
    expect(mockSaveAnswer).toHaveBeenCalledWith({ a: 1 })
    expect(mockSavePosition).not.toHaveBeenCalled()
  })

  it('routes a position save to saveQuizPosition', async () => {
    mockSavePosition.mockResolvedValue({ success: true })
    await expect(fire('position', { p: 1 })).resolves.toEqual({ outcome: 'saved' })
    expect(mockSavePosition).toHaveBeenCalledWith({ p: 1 })
    expect(mockSaveAnswer).not.toHaveBeenCalled()
  })

  it('reports stale when the server ignored an older save', async () => {
    mockSaveAnswer.mockResolvedValue({ success: true, stale: true })
    await expect(fire()).resolves.toEqual({ outcome: 'stale' })
  })

  it('gives the mapped message of the server with the refusal', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: MAPPED })
    await expect(fire()).resolves.toEqual({ outcome: 'refused', message: MAPPED })
  })

  it.each([
    ['refuses the input as invalid', async () => ({ success: false, error: INVALID_INPUT })],
    ['has no mapped message', async () => ({ success: false, error: 'Could not save progress' })],
    ['cannot be reached', () => Promise.reject(new Error('offline'))],
    [
      'call throws at once',
      () => {
        throw new Error('boom')
      },
    ],
  ])('only warns, and reports refused without a message, when the server %s', async (_l, call) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockSavePosition.mockImplementation(call)
    await expect(fire('position')).resolves.toEqual({ outcome: 'refused' })
    expect(warn).toHaveBeenCalled()
  })

  it.each(['answer', 'position'] as const)(
    'sends no %s once the session was taken over',
    async (kind) => {
      markTakenOver('s')
      await expect(fire(kind)).resolves.toEqual({ outcome: 'refused' })
      expect(mockSaveAnswer).not.toHaveBeenCalled()
      expect(mockSavePosition).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['reports a takeover', 'server', PROGRESS_ERROR_MESSAGES.session_taken_over],
    ['finds the sign-in expired', 'signed-out', SIGN_IN],
  ])('gives no message when the server %s', async (_l, why, error) => {
    mockClassify.mockResolvedValue(why)
    mockSaveAnswer.mockResolvedValue({ success: false, error })
    await expect(fire()).resolves.toEqual({ outcome: 'refused' })
  })
})

describe('fireProgressSave on a held answer save', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not hold an answer whose input is invalid', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: INVALID_INPUT })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const outcome = fire()
    await vi.advanceTimersByTimeAsync(0)
    await expect(outcome).resolves.toEqual({ outcome: 'refused' })
    expect(mockSaveAnswer).toHaveBeenCalledTimes(1)
  })

  it('settles as refused when the student continues without a persistent transient failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockSaveAnswer.mockResolvedValue({ success: false, error: 'Could not save progress' })
    const outcome = fire()
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(4000)
    expect(mockSaveAnswer).toHaveBeenCalledTimes(3)
    skipRefusedSave()
    await expect(outcome).resolves.toEqual({ outcome: 'refused' })
    expect(mockSaveAnswer).toHaveBeenCalledTimes(3)
  })

  it('resends a held answer on Try again and reports saved once it lands', async () => {
    mockSaveAnswer
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: true })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const outcome = fire()
    await vi.advanceTimersByTimeAsync(6000)
    retryRefusedSave()
    await expect(outcome).resolves.toEqual({ outcome: 'saved' })
    expect(mockSaveAnswer).toHaveBeenCalledTimes(4)
  })

  it('retries a held answer with the same input and so the same sequence', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const input = buildAnswerInput({
      sessionId: 's',
      deviceId: 'd',
      questionId: 'q',
      timeSpentMs: 10,
      seq: 3,
      draft: { selectedOptionId: 'a' },
    })
    mockSaveAnswer
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: false, error: 'Could not save progress' })
      .mockResolvedValueOnce({ success: true, stale: false })
    const outcome = fire('answer', input)
    await vi.advanceTimersByTimeAsync(6000)
    await expect(outcome).resolves.toEqual({ outcome: 'saved' })
    const sent = mockSaveAnswer.mock.calls.map((c) => (c[0] as { seq: number }).seq)
    expect(sent).toEqual([3, 3, 3])
  })
})
