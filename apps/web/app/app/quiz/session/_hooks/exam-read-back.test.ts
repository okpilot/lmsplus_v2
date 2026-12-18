import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockReadBack } = vi.hoisted(() => ({ mockReadBack: vi.fn() }))
vi.mock('../_utils/read-back-answer', () => ({
  readBackAnswer: (...a: unknown[]) => mockReadBack(...a),
}))

import { answerInput } from '@/lib/test-support/answer-input'
import { endsWith, Q1, SESSION, setupExam } from '@/lib/test-support/exam-answer-harness'
import { _resetConnectionState, setConnectionStatus } from '../_utils/connection-state'
import { resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover, markTakenOver } from '../_utils/session-takeover'
import { _resetUnsavedAnswers, trackAnswerSend } from '../_utils/unsaved-answers'
import { buildReadBack } from './exam-read-back'

const Q3 = '00000000-0000-4000-a000-000000000033'
const A = { selectedOptionId: 'a', responseTimeMs: 1 }
const SESSION_WIDE = { reason: 'The time limit for this session has passed.', sameResult: false }

type Harness = ReturnType<typeof setupExam>

function opts(over: { isBlocked?: () => boolean; isMultipleChoice?: () => boolean } = {}) {
  return { isBlocked: () => false, isMultipleChoice: () => true, ...over }
}

/** Wires the read-back to the harness; every dispatch is recorded. */
function wire(t: Harness, over: Parameters<typeof opts>[0] = {}) {
  const events = t.events
  const rb = buildReadBack({
    sessionId: SESSION,
    ...opts(over),
    isChanging: (q) => t.b().isChanging(q),
    dispatch: (q, e) => {
      events.push(e)
      return t.b().dispatch(q, e)
    },
    getModel: (q) => t.b().getModel(q),
    unknownIds: () => t.b().unknownIds(),
    runPin: t.handlers.runPin,
  })
  return { rb, events }
}

/** A: acknowledged. B was sent with seq 2, its save call threw and the session then refused. */
function unknownAB(t: Harness, q = Q1) {
  act(() => {
    t.b().dispatch(q, { type: 'record', answer: { selectedOptionId: 'b', responseTimeMs: 1 } })
    t.b().dispatch(q, { type: 'sent', draft: { selectedOptionId: 'b' }, seq: 2, pin: false })
    t.b().dispatch(q, { type: 'thrown', seq: 2 })
    t.b().dispatch(q, { type: 'rejected', seq: 2, refusal: SESSION_WIDE })
  })
}

/** B@2, C@4, B@6 all threw: a stored B is not known to beat C, so the model asks for a pin. */
function unknownNeedingPin(t: Harness) {
  const send = (id: string, seq: number) => {
    t.b().dispatch(Q1, { type: 'record', answer: { selectedOptionId: id, responseTimeMs: 1 } })
    t.b().dispatch(Q1, { type: 'sent', draft: { selectedOptionId: id }, seq, pin: false })
    t.b().dispatch(Q1, { type: 'thrown', seq })
  }
  act(() => {
    send('b', 2)
    t.b().dispatch(Q1, { type: 'rejected', seq: 2, refusal: SESSION_WIDE })
    send('c', 4)
    send('b', 6)
    t.b().dispatch(Q1, { type: 'rejected', seq: 6, refusal: SESSION_WIDE })
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  _resetConnectionState()
  _resetSessionTakeover()
  _resetUnsavedAnswers()
  mockReadBack.mockResolvedValue({ kind: 'unreachable' })
})

describe('the read-back — when it is issued', () => {
  const eligible = () => {
    const t = setupExam({ initial: { [Q1]: A } })
    unknownAB(t)
    return t
  }

  it('asks the server once for an unknown question', async () => {
    const t = eligible()
    await act(async () => wire(t).rb.readBack(Q1))
    expect(mockReadBack).toHaveBeenCalledTimes(1)
    expect(mockReadBack).toHaveBeenCalledWith(SESSION, Q1)
  })

  it.each([
    [
      'a Submit, Save or Discard runs or the timer submit started',
      () => ({ isBlocked: () => true }),
    ],
    ['the question is not multiple choice', () => ({ isMultipleChoice: () => false })],
  ])('asks nothing when %s', async (_name, over) => {
    const t = eligible()
    await act(async () => wire(t, over()).rb.readBack(Q1))
    expect(mockReadBack).not.toHaveBeenCalled()
  })

  it.each(['offline', 'slow', 'signed-out'] as const)(
    'asks nothing while the status is %s',
    async (status) => {
      const t = eligible()
      setConnectionStatus(status)
      await act(async () => wire(t).rb.readBack(Q1))
      expect(mockReadBack).not.toHaveBeenCalled()
    },
  )

  it('asks nothing when the session was taken over', async () => {
    const t = eligible()
    markTakenOver(SESSION)
    await act(async () => wire(t).rb.readBack(Q1))
    expect(mockReadBack).not.toHaveBeenCalled()
  })

  it('asks nothing while a change of the answer is open', async () => {
    const t = eligible()
    act(() => t.b().startChange())
    await act(async () => wire(t).rb.readBack(Q1))
    expect(mockReadBack).not.toHaveBeenCalled()
  })

  it('asks nothing while the question has an open send in the ledger', async () => {
    const t = eligible()
    trackAnswerSend({
      sessionId: SESSION,
      questionId: Q1,
      input: answerInput({ questionId: Q1, answer: { selectedOptionId: 'b' } }),
    })
    await act(async () => wire(t).rb.readBack(Q1))
    expect(mockReadBack).not.toHaveBeenCalled()
  })

  it('asks nothing for a question whose state is not unknown, or that is already resolving', async () => {
    const plain = setupExam({ initial: { [Q1]: A } })
    await act(async () => wire(plain).rb.readBack(Q1))
    const busy = eligible()
    act(() => busy.b().dispatch(Q1, { type: 'lock' }))
    await act(async () => wire(busy).rb.readBack(Q1))
    expect(mockReadBack).not.toHaveBeenCalled()
  })

  it('reads each unknown question once for readBackUnknown', async () => {
    const t = setupExam({ initial: { [Q1]: A, [Q3]: A } })
    unknownAB(t, Q1)
    unknownAB(t, Q3)
    await act(async () => wire(t).rb.readBackUnknown())
    expect(mockReadBack.mock.calls.map((c) => c[1]).sort()).toEqual([Q1, Q3].sort())
  })
})

describe('the read-back — the answer it finds', () => {
  it('accepts the stored answer without a pin when no other send could land after it', async () => {
    const t = setupExam({ initial: { [Q1]: A } })
    unknownAB(t)
    mockReadBack.mockResolvedValue({ kind: 'draft', optionId: 'b' })
    await act(async () => wire(t).rb.readBack(Q1))
    expect(t.resendAccepted).not.toHaveBeenCalled()
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.b().answerStates.size).toBe(0)
  })

  it('keeps unknown when the read finds nothing it can use', async () => {
    const t = setupExam({ initial: { [Q1]: A } })
    unknownAB(t)
    mockReadBack.mockResolvedValue({ kind: 'none' })
    await act(async () => wire(t).rb.readBack(Q1))
    expect(t.resendAccepted).not.toHaveBeenCalled()
    expect(t.b().answerStates.get(Q1)?.kind).toBe('unknown')
  })
})

describe('the read-back — the lock and the pin', () => {
  it('takes the lock once, sends one pin under lockPin, and releases once after the pin settled', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      resendAccepted: (_q, d, h) => endsWith('saved', { seq: 20 })(d, h),
    })
    unknownNeedingPin(t)
    mockReadBack.mockResolvedValue({ kind: 'draft', optionId: 'b' })
    await act(async () => wire(t).rb.readBack(Q1))
    expect(t.events.map((e) => e.type)).toEqual([
      'lock',
      'readBack',
      'lockPin',
      'sent',
      'saved',
      'unlock',
    ])
    expect(t.resendAccepted).toHaveBeenCalledTimes(1)
    expect(t.resendAccepted).toHaveBeenCalledWith(Q1, { selectedOptionId: 'b' }, expect.any(Object))
    expect(t.b().getModel(Q1)?.resolving).toBeUndefined()
    expect(t.b().savedIds.has(Q1)).toBe(true)
  })

  it('records one lock, one lockPin and one unlock for a read-back with a pin', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      resendAccepted: (_q, d, h) => endsWith('saved', { seq: 20 })(d, h),
    })
    unknownNeedingPin(t)
    mockReadBack.mockResolvedValue({ kind: 'draft', optionId: 'b' })
    await act(async () => wire(t).rb.readBack(Q1))
    const count = (type: string) => t.events.filter((e) => e.type === type).length
    expect([count('lock'), count('lockPin'), count('unlock')]).toEqual([1, 1, 1])
  })

  it('shows the pin letter while the pin is sent, and Change Answer stays off until it ends', async () => {
    let seenDuring: unknown
    let t: Harness | undefined
    t = setupExam({
      initial: { [Q1]: A },
      resendAccepted: async (_q, d, h) => {
        seenDuring = t?.b().getModel(Q1)?.resolving
        return endsWith('saved', { seq: 20 })(d, h)
      },
    })
    unknownNeedingPin(t)
    mockReadBack.mockResolvedValue({ kind: 'draft', optionId: 'b' })
    await act(async () => wire(t).rb.readBack(Q1))
    expect(seenDuring).toEqual({ pin: { selectedOptionId: 'b' } })
  })

  it('keeps unknown, asks again for nothing and unlocks when the pin is refused for the whole session', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      resendAccepted: (_q, d, h) => endsWith('rejected', { seq: 20, refusal: SESSION_WIDE })(d, h),
    })
    unknownNeedingPin(t)
    mockReadBack.mockResolvedValue({ kind: 'draft', optionId: 'b' })
    await act(async () => wire(t).rb.readBack(Q1))
    expect(t.b().answerStates.get(Q1)?.kind).toBe('unknown')
    expect(t.b().getModel(Q1)?.resolving).toBeUndefined()
    expect(mockReadBack).toHaveBeenCalledTimes(1)
    expect(t.readBack).not.toHaveBeenCalled()
    expect(t.resendAccepted).toHaveBeenCalledTimes(1)
  })
})

describe('the read-back — a result that arrives too late', () => {
  it('is dropped when a Submit started while the read ran, and the lock is released', async () => {
    const t = setupExam({ initial: { [Q1]: A } })
    unknownAB(t)
    let blocked = false
    mockReadBack.mockImplementation(async () => {
      blocked = true
      return { kind: 'draft', optionId: 'b' }
    })
    await act(async () => wire(t, { isBlocked: () => blocked }).rb.readBack(Q1))
    expect(t.b().answerStates.get(Q1)?.kind).toBe('unknown')
    expect(t.b().savedIds.has(Q1)).toBe(false)
    expect(t.b().getModel(Q1)?.resolving).toBeUndefined()
  })

  it('is dropped when the runner unmounted while the read ran', async () => {
    const t = setupExam({ initial: { [Q1]: A } })
    unknownAB(t)
    mockReadBack.mockImplementation(async () => {
      resetRunnerExit()
      return { kind: 'draft', optionId: 'b' }
    })
    await act(async () => wire(t).rb.readBack(Q1))
    expect(t.b().answerStates.get(Q1)?.kind).toBe('unknown')
  })

  it('is dropped when the answer changed while the read ran', async () => {
    const t = setupExam({ initial: { [Q1]: A } })
    unknownAB(t)
    mockReadBack.mockImplementation(async () => {
      act(() => {
        t.b().dispatch(Q1, { type: 'record', answer: { selectedOptionId: 'd', responseTimeMs: 1 } })
      })
      return { kind: 'draft', optionId: 'b' }
    })
    await act(async () => wire(t).rb.readBack(Q1))
    expect(t.b().answers.get(Q1)?.selectedOptionId).toBe('d')
    expect(t.b().savedIds.has(Q1)).toBe(false)
  })
})
