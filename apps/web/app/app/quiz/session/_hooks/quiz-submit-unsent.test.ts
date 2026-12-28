import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFinish, mockDiscard } = vi.hoisted(() => ({
  mockFinish: vi.fn(),
  mockDiscard: vi.fn(),
}))

vi.mock('../../actions/finish', () => ({
  finishQuizSession: (...a: unknown[]) => mockFinish(...a),
}))
vi.mock('../../actions/discard', () => ({
  discardQuiz: (...a: unknown[]) => mockDiscard(...a),
}))
vi.mock('../../actions/saved-quiz', () => ({ saveQuizForLater: vi.fn() }))

import { _resetRunnerExit, resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { handleDiscardSession, handleSubmitSession } from './quiz-submit'

const USER = 'user-1'
const SESSION = '00000000-0000-4000-a000-000000000001'
const KEY = `quiz-unsent:${USER}:${SESSION}`
const OTHER_KEY = `quiz-unsent:${USER}:00000000-0000-4000-a000-000000000002`
const VALUE = JSON.stringify({
  q1: { questionType: 'multiple_choice', answer: { selectedOptionId: 'a' }, responseTimeMs: 1 },
})

const base = () => ({
  userId: USER,
  sessionId: SESSION,
  router: { replace: vi.fn() } as never,
  setSubmitting: vi.fn(),
  setError: vi.fn(),
})
const submit = (over: object = {}) =>
  handleSubmitSession({
    ...base(),
    answers: new Map([['q1', { selectedOptionId: 'a', responseTimeMs: 1 }]]),
    onSuccess: vi.fn(),
    ...over,
  })

beforeEach(() => {
  vi.resetAllMocks()
  _resetRunnerExit()
  _resetSessionTakeover()
  sessionStorage.clear()
  sessionStorage.setItem(KEY, VALUE)
  sessionStorage.setItem(OTHER_KEY, VALUE)
})

describe('the stored answers of a session at its end', () => {
  it('stay after a failed submit and are removed after a successful one', async () => {
    mockFinish.mockResolvedValueOnce({ success: false, error: 'no' })
    await submit()
    expect(sessionStorage.getItem(KEY)).toBe(VALUE)

    mockFinish.mockResolvedValueOnce({ success: true })
    await submit()

    expect(sessionStorage.getItem(KEY)).toBeNull()
    expect(sessionStorage.getItem(OTHER_KEY)).toBe(VALUE)
  })

  it('stay when the exam has extra time and are removed when it ends', async () => {
    const confirmTimeOver = vi.fn().mockResolvedValueOnce('running')
    await submit({ isExam: true, timeOver: true, confirmTimeOver })
    expect(sessionStorage.getItem(KEY)).toBe(VALUE)

    confirmTimeOver.mockResolvedValueOnce('ended')
    await submit({ isExam: true, timeOver: true, confirmTimeOver })

    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  it('are removed by a discard that ends after the student left the page', async () => {
    mockDiscard.mockImplementationOnce(async () => {
      resetRunnerExit()
      return { success: true }
    })
    const opts = base()

    await handleDiscardSession(opts)

    expect((opts.router as { replace: unknown }).replace).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  it('stay after a failed discard and are removed after a successful one', async () => {
    mockDiscard.mockResolvedValueOnce({ success: false, error: 'no' })
    await handleDiscardSession(base())
    expect(sessionStorage.getItem(KEY)).toBe(VALUE)

    mockDiscard.mockResolvedValueOnce({ success: true })
    await handleDiscardSession(base())

    expect(sessionStorage.getItem(KEY)).toBeNull()
    expect(sessionStorage.getItem(OTHER_KEY)).toBe(VALUE)
  })
})
