import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFire } = vi.hoisted(() => ({ mockFire: vi.fn() }))

vi.mock('./progress-save', async (orig) => ({
  ...(await orig<typeof import('./progress-save')>()),
  fireProgressSave: (...a: unknown[]) => mockFire(...a),
}))

import {
  buildRunnerSaves,
  resendUnsavedAnswers,
  sendAnswerSave,
  sendPositionSave,
} from './progress-sync-saves'
import { _resetQuizDeviceId } from './quiz-device-id'
import { _resetUnsavedAnswers, failedAnswers } from './unsaved-answers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const QID = '00000000-0000-4000-a000-000000000011'
const QID2 = '00000000-0000-4000-a000-000000000012'
const handlers = { onSuccess: vi.fn(), onMappedError: vi.fn() }

beforeEach(() => {
  vi.resetAllMocks()
  mockFire.mockResolvedValue('saved')
  _resetQuizDeviceId()
  _resetUnsavedAnswers()
  vi.spyOn(Date, 'now').mockReturnValue(1_005_000)
})

describe('sendPositionSave', () => {
  it('sends the target index, the pins and the left question visit time', () => {
    sendPositionSave({
      sessionId: SESSION,
      target: 2,
      pins: new Set([QID]),
      leaving: { questionId: QID, startedAt: 1_000_000 },
      ...handlers,
    })
    expect(mockFire).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'position',
        input: expect.objectContaining({
          sessionId: SESSION,
          currentIndex: 2,
          pinnedQuestionIds: [QID],
          leaving: { questionId: QID, timeSpentMs: 5000 },
        }),
      }),
    )
  })

  it('omits the leaving question when the position moves in place', () => {
    sendPositionSave({ sessionId: SESSION, target: 1, pins: new Set(), ...handlers })
    const call = mockFire.mock.calls[0]?.[0] as { input: object }
    expect(call.input).not.toHaveProperty('leaving')
  })
})

describe('sendAnswerSave', () => {
  it('sends the chosen option with the elapsed visit time', () => {
    sendAnswerSave({
      sessionId: SESSION,
      questionId: QID,
      draft: { selectedOptionId: 'a' },
      startedAt: 1_000_000,
      ...handlers,
    })
    expect(mockFire).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'answer',
        input: expect.objectContaining({
          questionId: QID,
          answer: { selectedOptionId: 'a' },
          timeSpentMs: 5000,
        }),
      }),
    )
  })

  it('saves nothing for a draft that carries no answer', async () => {
    const outcome = sendAnswerSave({
      sessionId: SESSION,
      questionId: QID,
      draft: {},
      startedAt: 0,
      ...handlers,
    })
    expect(mockFire).not.toHaveBeenCalled()
    expect(await outcome).toBeUndefined()
  })

  it('resolves the save outcome', async () => {
    mockFire.mockResolvedValue('rejected')
    const outcome = sendAnswerSave({
      sessionId: SESSION,
      questionId: QID,
      draft: { selectedOptionId: 'a' },
      startedAt: 1_000_000,
      ...handlers,
    })
    expect(await outcome).toEqual({
      outcome: 'rejected',
      seq: 1,
      refusal: { reason: undefined, sameResult: false },
    })
  })
})

describe('answer save sequence', () => {
  const seqOf = (n: number) => {
    const call = mockFire.mock.calls[n]?.[0] as { input: { seq: number } } | undefined
    return call?.input.seq
  }
  const sendTo = (questionId: string, option: string) =>
    sendAnswerSave({
      sessionId: SESSION,
      questionId,
      draft: { selectedOptionId: option },
      startedAt: 1_000_000,
      ...handlers,
    })

  it('gives each new answer save a higher sequence than the one before', () => {
    sendTo(QID, 'a')
    sendTo(QID, 'b')
    sendTo(QID2, 'c')
    expect([seqOf(0), seqOf(1), seqOf(2)]).toEqual([1, 2, 3])
  })

  it('starts the sequence at 1 on a new page load', () => {
    sendTo(QID, 'a')
    _resetQuizDeviceId()
    sendTo(QID, 'b')
    expect([seqOf(0), seqOf(1)]).toEqual([1, 1])
  })
})

describe('buildRunnerSaves', () => {
  const deps = (enabled: boolean, question?: { id: string }) => ({
    sessionId: SESSION,
    enabled,
    currentQuestion: () => question,
    visitStartedAt: () => 1_000_000,
    ...handlers,
  })

  it('records the time spent on the question being left', () => {
    buildRunnerSaves(deps(true, { id: QID })).savePosition(3, new Set(), true)
    expect(mockFire).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          currentIndex: 3,
          leaving: { questionId: QID, timeSpentMs: 5000 },
        }),
      }),
    )
  })

  it('saves the answer for the question on screen', () => {
    buildRunnerSaves(deps(true, { id: QID })).saveAnswer({ selectedOptionId: 'b' })
    expect(mockFire).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'answer',
        input: expect.objectContaining({ questionId: QID }),
      }),
    )
  })

  it('saves nothing when saving is disabled', async () => {
    const saves = buildRunnerSaves(deps(false, { id: QID }))
    saves.savePosition(1, new Set(), true)
    const outcome = saves.saveAnswer({ selectedOptionId: 'b' })
    expect(mockFire).not.toHaveBeenCalled()
    expect(await outcome).toBeUndefined()
  })

  it('resolves the answer save outcome', async () => {
    mockFire.mockResolvedValue('failed')
    const outcome = buildRunnerSaves(deps(true, { id: QID })).saveAnswer({ selectedOptionId: 'b' })
    expect(await outcome).toEqual({ outcome: 'failed', seq: 1 })
  })
})

describe('resendUnsavedAnswers', () => {
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const send = (answer: string) =>
    sendAnswerSave({
      sessionId: SESSION,
      questionId: QID,
      draft: { selectedOptionId: answer },
      startedAt: 1_000_000,
      ...handlers,
    })
  const sentInput = (n: number) =>
    (mockFire.mock.calls[n]?.[0] as { input: unknown } | undefined)?.input
  const resend = () => resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn() })

  it('re-sends a failed answer save with the same input and leaves nothing failed when it lands', async () => {
    mockFire.mockResolvedValueOnce('failed')
    send('a')
    await settle()
    const original = sentInput(0)
    expect(original).toBeDefined()
    mockFire.mockResolvedValueOnce('saved')
    await resend()
    expect(failedAnswers(SESSION)).toEqual([])
    expect(mockFire).toHaveBeenCalledTimes(2)
    expect(sentInput(1)).toBe(original)
  })

  it('leaves the answer failed when the re-sent save fails again', async () => {
    mockFire.mockResolvedValue('failed')
    send('a')
    await settle()
    await resend()
    expect(failedAnswers(SESSION)).toHaveLength(1)
    expect(mockFire).toHaveBeenCalledTimes(2)
  })

  const sendSecond = () =>
    sendAnswerSave({
      sessionId: SESSION,
      questionId: QID2,
      draft: { selectedOptionId: 'b' },
      startedAt: 1_000_000,
      ...handlers,
    })

  it('re-sends failed answers for two questions with their own inputs and leaves nothing failed when both land', async () => {
    mockFire.mockResolvedValueOnce('failed').mockResolvedValueOnce('failed')
    send('a')
    sendSecond()
    await settle()
    const [first, second] = [sentInput(0), sentInput(1)]
    expect(first).not.toEqual(second)
    mockFire.mockResolvedValue('saved')
    await resend()
    expect(failedAnswers(SESSION)).toEqual([])
    expect(mockFire).toHaveBeenCalledTimes(4)
    expect(sentInput(2)).toBe(first)
    expect(sentInput(3)).toBe(second)
  })

  it('leaves one answer failed when one of two re-sent answers still fails', async () => {
    mockFire.mockResolvedValueOnce('failed').mockResolvedValueOnce('failed')
    send('a')
    sendSecond()
    await settle()
    mockFire.mockResolvedValueOnce('saved').mockResolvedValueOnce('failed')
    await resend()
    expect(failedAnswers(SESSION)).toHaveLength(1)
    expect(mockFire).toHaveBeenCalledTimes(4)
  })

  it('re-sends a failed answer with its original sequence and gives a new answer a higher one', async () => {
    mockFire.mockResolvedValueOnce('failed')
    send('a')
    await settle()
    mockFire.mockResolvedValue('saved')
    await resend()
    send('b')
    await settle()
    const seqs = [0, 1, 2].map((n) => (sentInput(n) as { seq: number }).seq)
    expect(seqs).toEqual([1, 1, 2])
  })

  it('treats a stale outcome as settled: not re-sent and not reported rejected', async () => {
    mockFire.mockResolvedValueOnce('stale')
    send('a')
    await settle()
    const onEnd = vi.fn()
    await resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onEnd })
    expect(failedAnswers(SESSION)).toEqual([])
    expect(mockFire).toHaveBeenCalledTimes(1)
    expect(onEnd).not.toHaveBeenCalledWith(QID, expect.objectContaining({ outcome: 'rejected' }))
  })

  it('treats a stale re-send as settled and not rejected', async () => {
    mockFire.mockResolvedValueOnce('failed')
    send('a')
    await settle()
    mockFire.mockResolvedValueOnce('stale')
    const onEnd = vi.fn()
    await resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onEnd })
    expect(failedAnswers(SESSION)).toEqual([])
    await resend()
    expect(mockFire).toHaveBeenCalledTimes(2)
    expect(onEnd).not.toHaveBeenCalledWith(QID, expect.objectContaining({ outcome: 'rejected' }))
  })

  it('does not re-send an answer the server rejected and leaves nothing failed', async () => {
    mockFire.mockResolvedValueOnce('rejected')
    send('a')
    await settle()
    await resend()
    expect(failedAnswers(SESSION)).toEqual([])
    expect(mockFire).toHaveBeenCalledTimes(1)
  })

  it('re-sends an answer that failed rather than was rejected', async () => {
    mockFire.mockResolvedValueOnce('failed')
    send('a')
    await settle()
    mockFire.mockResolvedValueOnce('saved')
    await resend()
    expect(failedAnswers(SESSION)).toEqual([])
    expect(mockFire).toHaveBeenCalledTimes(2)
  })

  it('leaves nothing failed when the re-send itself is rejected', async () => {
    mockFire.mockResolvedValueOnce('failed')
    send('a')
    await settle()
    mockFire.mockResolvedValueOnce('rejected')
    await resend()
    await resend()
    expect(failedAnswers(SESSION)).toEqual([])
    expect(mockFire).toHaveBeenCalledTimes(2)
  })

  it('reports the question whose re-sent answer the server rejected', async () => {
    mockFire.mockResolvedValueOnce('failed')
    send('a')
    await settle()
    mockFire.mockResolvedValueOnce('rejected')
    const onEnd = vi.fn()
    await resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onEnd })
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd).toHaveBeenCalledWith(QID, {
      outcome: 'rejected',
      seq: 1,
      refusal: { reason: undefined, sameResult: false },
    })
  })

  it.each(['saved', 'failed'] as const)(
    'does not report a question whose re-sent answer %s',
    async (outcome) => {
      mockFire.mockResolvedValueOnce('failed')
      send('a')
      await settle()
      mockFire.mockResolvedValueOnce(outcome)
      const onEnd = vi.fn()
      await resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onEnd })
      expect(onEnd).not.toHaveBeenCalledWith(QID, expect.objectContaining({ outcome: 'rejected' }))
    },
  )

  it('sends nothing when no answer save failed', async () => {
    await resend()
    expect(failedAnswers(SESSION)).toEqual([])
    expect(mockFire).not.toHaveBeenCalled()
  })

  it('resolves with no value', async () => {
    await expect(resend()).resolves.toBeUndefined()
  })

  it('does not re-send an answer save that landed', async () => {
    send('a')
    await settle()
    await resend()
    expect(mockFire).toHaveBeenCalledTimes(1)
  })
})
