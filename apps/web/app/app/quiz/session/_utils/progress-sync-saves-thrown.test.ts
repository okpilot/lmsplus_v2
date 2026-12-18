import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFire } = vi.hoisted(() => ({ mockFire: vi.fn() }))

vi.mock('./progress-save', async (orig) => ({
  ...(await orig<typeof import('./progress-save')>()),
  fireProgressSave: (...a: unknown[]) => mockFire(...a),
}))

import { answerInput } from '@/lib/test-support/answer-input'
import { mapProgressRpcError } from '../../actions/progress-error-messages'
import * as sync from './progress-sync-saves'
import { _resetQuizDeviceId } from './quiz-device-id'
import {
  _resetUnsavedAnswers,
  blockingAnswers,
  failedAnswers,
  settleAnswerSend,
  trackAnswerSend,
} from './unsaved-answers'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const SESSION_WIDE = 'This session has already ended.'
const SAME_RESULT = mapProgressRpcError('question_not_in_session', 'fallback')

beforeEach(() => {
  vi.resetAllMocks()
  _resetQuizDeviceId()
  _resetUnsavedAnswers()
})

const sendOpts = () => ({
  sessionId: SESSION,
  questionId: Q1,
  draft: { selectedOptionId: 'opt-b' },
  startedAt: Date.now(),
  onSuccess: vi.fn(),
  onMappedError: vi.fn(),
})

/** A save whose call threw once, then ended with `outcome`. */
function throwThen(outcome: string) {
  mockFire.mockImplementation(async (opts: { onThrown?: () => void }) => {
    opts.onThrown?.()
    return outcome
  })
}

describe('sendAnswerSave — a save that threw and was then rejected', () => {
  it('resolves rejected with its seq, reports the throw by seq, and leaves nothing blocking', async () => {
    throwThen('rejected')
    const onThrown = vi.fn()
    const result = await sync.sendAnswerSave({ ...sendOpts(), onThrown })
    expect(result).toEqual({
      outcome: 'rejected',
      seq: 1,
      refusal: { reason: undefined, sameResult: false },
    })
    expect(onThrown).toHaveBeenCalledWith(1)
    expect(failedAnswers(SESSION)).toEqual([])
    expect(blockingAnswers(SESSION)).toEqual([])
  })

  it('still resolves rejected when the save never threw', async () => {
    mockFire.mockResolvedValue('rejected')
    const onThrown = vi.fn()
    expect(await sync.sendAnswerSave({ ...sendOpts(), onThrown })).toEqual({
      outcome: 'rejected',
      seq: 1,
      refusal: { reason: undefined, sameResult: false },
    })
    expect(onThrown).not.toHaveBeenCalled()
  })

  it('still resolves saved after a throw', async () => {
    throwThen('saved')
    expect(await sync.sendAnswerSave(sendOpts())).toEqual({ outcome: 'saved', seq: 1 })
  })

  it('reports the seq of the send before it is fired', async () => {
    mockFire.mockResolvedValue('saved')
    const onSent = vi.fn()
    await sync.sendAnswerSave({ ...sendOpts(), onSent })
    expect(onSent).toHaveBeenCalledWith(1)
  })
})

/** A save the server refused with a displayable message; `threw` makes the call throw first. */
function refusedWith(reason: string | undefined, threw = false) {
  mockFire.mockImplementation(
    async (opts: { onThrown?: () => void; onMappedError: (m: string) => void }) => {
      if (threw) opts.onThrown?.()
      if (reason !== undefined) opts.onMappedError(reason)
      return 'rejected'
    },
  )
}

describe('sendAnswerSave — the refusal of a send', () => {
  it('carries a session-wide reason with sameResult false, and still calls onMappedError', async () => {
    refusedWith(SESSION_WIDE)
    const opts = sendOpts()
    const result = await sync.sendAnswerSave(opts)
    expect(result).toEqual({
      outcome: 'rejected',
      seq: 1,
      refusal: { reason: SESSION_WIDE, sameResult: false },
    })
    expect(opts.onMappedError).toHaveBeenCalledWith(SESSION_WIDE)
  })

  it('carries a same-result reason with sameResult true', async () => {
    refusedWith(SAME_RESULT)
    expect(await sync.sendAnswerSave(sendOpts())).toEqual({
      outcome: 'rejected',
      seq: 1,
      refusal: { reason: SAME_RESULT, sameResult: true },
    })
  })

  it('carries the reason after a throw and reports the throw', async () => {
    refusedWith(SESSION_WIDE, true)
    const onThrown = vi.fn()
    expect(await sync.sendAnswerSave({ ...sendOpts(), onThrown })).toEqual({
      outcome: 'rejected',
      seq: 1,
      refusal: { reason: SESSION_WIDE, sameResult: false },
    })
    expect(onThrown).toHaveBeenCalledWith(1)
  })

  it('carries a same-result reason after a throw', async () => {
    refusedWith(SAME_RESULT, true)
    const result = await sync.sendAnswerSave(sendOpts())
    expect(result?.refusal).toEqual({ reason: SAME_RESULT, sameResult: true })
  })

  it('has no refusal when the save succeeds', async () => {
    mockFire.mockResolvedValue('saved')
    expect((await sync.sendAnswerSave(sendOpts()))?.refusal).toBeUndefined()
  })
})

describe('resendUnsavedAnswers — a re-send that threw and was then rejected', () => {
  function failed(accepted?: boolean) {
    const input = answerInput({ questionId: Q1, answer: { selectedOptionId: 'opt-b' } })
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input, accepted })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
    return input
  }

  it('reports the throw by seq, ends rejected with its refusal and settles the entry', async () => {
    const input = failed()
    refusedWith(SESSION_WIDE, true)
    const onThrown = vi.fn()
    const onEnd = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onThrown, onEnd })
    expect(onThrown).toHaveBeenCalledWith(Q1, input.seq)
    expect(onEnd).toHaveBeenCalledWith(Q1, {
      outcome: 'rejected',
      seq: input.seq,
      refusal: { reason: SESSION_WIDE, sameResult: false },
    })
    expect(failedAnswers(SESSION)).toEqual([])
  })

  it('ends rejected with a same-result reason', async () => {
    const input = failed()
    refusedWith(SAME_RESULT, true)
    const onEnd = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onEnd })
    expect(onEnd).toHaveBeenCalledWith(Q1, {
      outcome: 'rejected',
      seq: input.seq,
      refusal: { reason: SAME_RESULT, sameResult: true },
    })
  })

  it('reports the throw of a re-sent accepted answer too', async () => {
    const input = failed(true)
    throwThen('failed')
    const onThrown = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onThrown })
    expect(onThrown).toHaveBeenCalledWith(Q1, input.seq)
  })

  it('reports no throw when the re-send never threw, and ends rejected', async () => {
    const input = failed()
    mockFire.mockResolvedValue('rejected')
    const onThrown = vi.fn()
    const onEnd = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onThrown, onEnd })
    expect(onThrown).not.toHaveBeenCalled()
    expect(onEnd).toHaveBeenCalledWith(Q1, {
      outcome: 'rejected',
      seq: input.seq,
      refusal: { reason: undefined, sameResult: false },
    })
  })

  it('reports each re-send with its answer and seq before it is fired', async () => {
    const input = failed()
    mockFire.mockResolvedValue('saved')
    const onSent = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onSent })
    expect(onSent).toHaveBeenCalledWith(Q1, input.answer, input.seq)
  })
})
