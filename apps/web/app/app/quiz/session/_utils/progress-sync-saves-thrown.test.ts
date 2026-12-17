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
    expect(onRejected).toHaveBeenCalledWith(Q1)
  })
})
