import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFire } = vi.hoisted(() => ({ mockFire: vi.fn() }))

vi.mock('./progress-save', async (orig) => ({
  ...(await orig<typeof import('./progress-save')>()),
  fireProgressSave: (...a: unknown[]) => mockFire(...a),
}))

import { buildRunnerSaves, sendAnswerSave, sendPositionSave } from './progress-sync-saves'
import { _resetQuizDeviceId } from './quiz-device-id'

const SESSION = '00000000-0000-4000-a000-000000000001'
const QID = '00000000-0000-4000-a000-000000000011'
const QID2 = '00000000-0000-4000-a000-000000000012'
const REFUSED = { outcome: 'refused', message: 'Reason' }
const handlers = { onSuccess: vi.fn(), onMappedError: vi.fn() }

beforeEach(() => {
  vi.resetAllMocks()
  mockFire.mockResolvedValue({ outcome: 'saved' })
  _resetQuizDeviceId()
  // The stopwatch of the page. The device clock says something else.
  vi.spyOn(performance, 'now').mockReturnValue(1_005_000)
  vi.spyOn(Date, 'now').mockReturnValue(9_000_000)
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

describe('the result of a position save', () => {
  it.each([
    ['saved', { outcome: 'saved' }, 1, []],
    ['refused with a message', REFUSED, 0, [['Reason']]],
    ['refused without one', { outcome: 'refused' }, 0, []],
  ])('that is %s goes to the handlers', async (_l, result, successes, messages) => {
    mockFire.mockResolvedValue(result)
    sendPositionSave({ sessionId: SESSION, target: 1, pins: new Set(), ...handlers })
    await Promise.resolve()
    expect(handlers.onSuccess).toHaveBeenCalledTimes(successes)
    expect(handlers.onMappedError.mock.calls).toEqual(messages)
  })
})

describe('sendAnswerSave', () => {
  it('sends the chosen option with the elapsed visit time', () => {
    void sendAnswerSave({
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

  it('resolves a refusal with its message and reports it nowhere else', async () => {
    mockFire.mockResolvedValue(REFUSED)
    const outcome = sendAnswerSave({
      sessionId: SESSION,
      questionId: QID,
      draft: { selectedOptionId: 'a' },
      startedAt: 1_000_000,
      ...handlers,
    })
    expect(await outcome).toBe(REFUSED)
    expect(handlers.onSuccess).not.toHaveBeenCalled()
    expect(handlers.onMappedError).not.toHaveBeenCalled()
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
    void sendTo(QID, 'a')
    void sendTo(QID, 'b')
    void sendTo(QID2, 'c')
    expect([seqOf(0), seqOf(1), seqOf(2)]).toEqual([1, 2, 3])
  })

  it('starts the sequence at 1 on a new page load', () => {
    void sendTo(QID, 'a')
    _resetQuizDeviceId()
    void sendTo(QID, 'b')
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
    void buildRunnerSaves(deps(true, { id: QID })).saveAnswer({ selectedOptionId: 'b' })
    expect(mockFire).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'answer',
        input: expect.objectContaining({ questionId: QID }),
      }),
    )
  })

  it('sends the time spent on an answer that was recorded earlier', () => {
    void buildRunnerSaves(deps(true)).saveAnswer(
      { selectedOptionId: 'b' },
      { questionId: QID2, responseTimeMs: 1_200 },
    )
    expect(mockFire).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ questionId: QID2, timeSpentMs: 1_200 }),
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
    mockFire.mockResolvedValue(REFUSED)
    const outcome = buildRunnerSaves(deps(true, { id: QID })).saveAnswer({ selectedOptionId: 'b' })
    expect(await outcome).toBe(REFUSED)
  })
})
