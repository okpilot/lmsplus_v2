import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFire } = vi.hoisted(() => ({ mockFire: vi.fn() }))

vi.mock('./progress-save', async (orig) => ({
  ...(await orig<typeof import('./progress-save')>()),
  fireProgressSave: (...a: unknown[]) => mockFire(...a),
}))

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
  it('resolves undefined so no rollback or saved mark follows, and leaves nothing blocking', async () => {
    throwThen('rejected')
    const outcome = await sync.sendAnswerSave(sendOpts())
    expect(outcome).toBeUndefined()
    expect(failedAnswers(SESSION)).toEqual([])
    expect(blockingAnswers(SESSION)).toEqual([])
  })

  it('still resolves rejected when the save never threw', async () => {
    mockFire.mockResolvedValue('rejected')
    expect(await sync.sendAnswerSave(sendOpts())).toBe('rejected')
  })

  it('still resolves saved after a throw', async () => {
    throwThen('saved')
    expect(await sync.sendAnswerSave(sendOpts())).toBe('saved')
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

describe('sendAnswerSave — onRefused', () => {
  it('passes the mapped reason, still calls onMappedError, and fires before the outcome resolves', async () => {
    refusedWith('This session has already ended.')
    const order: string[] = []
    const opts = sendOpts()
    const onRefused = vi.fn(() => order.push('refused'))
    const outcome = await sync.sendAnswerSave({ ...opts, onRefused })
    order.push('resolved')
    expect(outcome).toBe('rejected')
    expect(onRefused).toHaveBeenCalledWith('This session has already ended.')
    expect(opts.onMappedError).toHaveBeenCalledWith('This session has already ended.')
    expect(order).toEqual(['refused', 'resolved'])
  })

  it('is not called when the save threw first', async () => {
    refusedWith('This session has already ended.', true)
    const onRefused = vi.fn()
    expect(await sync.sendAnswerSave({ ...sendOpts(), onRefused })).toBeUndefined()
    expect(onRefused).not.toHaveBeenCalled()
  })

  it('is not called for a rejection with no mapped message', async () => {
    refusedWith(undefined)
    const onRefused = vi.fn()
    expect(await sync.sendAnswerSave({ ...sendOpts(), onRefused })).toBe('rejected')
    expect(onRefused).not.toHaveBeenCalled()
  })

  it('is not called when the save succeeds', async () => {
    mockFire.mockResolvedValue('saved')
    const onRefused = vi.fn()
    await sync.sendAnswerSave({ ...sendOpts(), onRefused })
    expect(onRefused).not.toHaveBeenCalled()
  })
})

describe('sendAnswerSave — onUnknown', () => {
  it('A4: passes the mapped reason when the save threw and was then refused', async () => {
    refusedWith('This session has already ended.', true)
    const onUnknown = vi.fn()
    const onRefused = vi.fn()
    expect(await sync.sendAnswerSave({ ...sendOpts(), onRefused, onUnknown })).toBeUndefined()
    expect(onUnknown).toHaveBeenCalledWith('This session has already ended.')
    expect(onRefused).not.toHaveBeenCalled()
  })

  it('A4: is called with no reason when the refusal after the throw had no message', async () => {
    throwThen('rejected')
    const onUnknown = vi.fn()
    await sync.sendAnswerSave({ ...sendOpts(), onUnknown })
    expect(onUnknown).toHaveBeenCalledWith(undefined)
  })

  it('is not called when the save never threw', async () => {
    refusedWith('This session has already ended.')
    const onUnknown = vi.fn()
    await sync.sendAnswerSave({ ...sendOpts(), onUnknown })
    expect(onUnknown).not.toHaveBeenCalled()
  })

  it('is not called when the save threw and then landed', async () => {
    throwThen('saved')
    const onUnknown = vi.fn()
    await sync.sendAnswerSave({ ...sendOpts(), onUnknown })
    expect(onUnknown).not.toHaveBeenCalled()
  })
})

describe('resendUnsavedAnswers — onUnknown', () => {
  function failedAnswer() {
    const input = { sessionId: SESSION, questionId: Q1, selectedOptionId: 'opt-b' }
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
  }

  it('A4: reports the question and the reason when the re-send threw and was then refused', async () => {
    failedAnswer()
    refusedWith('This session has already ended.', true)
    const onUnknown = vi.fn()
    const onRejected = vi.fn()
    await sync.resendUnsavedAnswers({
      sessionId: SESSION,
      onMappedError: vi.fn(),
      onRejected,
      onUnknown,
    })
    expect(onUnknown).toHaveBeenCalledWith(Q1, 'This session has already ended.')
    expect(onRejected).not.toHaveBeenCalled()
  })

  it('is not called when the re-send never threw', async () => {
    failedAnswer()
    mockFire.mockResolvedValue('rejected')
    const onUnknown = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onUnknown })
    expect(onUnknown).not.toHaveBeenCalled()
  })
})

describe('resendUnsavedAnswers — a re-send that threw and was then rejected', () => {
  function failed(accepted?: boolean) {
    const input = { sessionId: SESSION, questionId: Q1, selectedOptionId: 'opt-b' }
    trackAnswerSend({ sessionId: SESSION, questionId: Q1, input, accepted })
    settleAnswerSend({ sessionId: SESSION, questionId: Q1, input, settled: false })
  }

  it('does not report the answer as rejected, and settles it', async () => {
    failed()
    throwThen('rejected')
    const onRejected = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onRejected })
    expect(onRejected).not.toHaveBeenCalled()
    expect(failedAnswers(SESSION)).toEqual([])
  })

  it('reports rejected when the re-send never threw', async () => {
    failed()
    mockFire.mockResolvedValue('rejected')
    const onRejected = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onRejected })
    expect(onRejected).toHaveBeenCalledWith(Q1, undefined)
  })

  it('passes the mapped reason with the rejected question', async () => {
    failed()
    refusedWith('This session has already ended.')
    const onRejected = vi.fn()
    await sync.resendUnsavedAnswers({ sessionId: SESSION, onMappedError: vi.fn(), onRejected })
    expect(onRejected).toHaveBeenCalledWith(Q1, 'This session has already ended.')
  })
})
