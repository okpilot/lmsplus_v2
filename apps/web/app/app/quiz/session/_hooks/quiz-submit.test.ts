import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PROGRESS_ERROR_MESSAGES } from '../../actions/progress-error-messages'
import { _resetSessionTakeover, clearTakenOver, isTakenOver } from '../_utils/session-takeover'

// ---- Mocks ----------------------------------------------------------------

const { mockFinishQuizSession, mockSaveQuizForLater, mockDiscardQuiz, mockRouterReplace } =
  vi.hoisted(() => ({
    mockFinishQuizSession: vi.fn(),
    mockSaveQuizForLater: vi.fn(),
    mockDiscardQuiz: vi.fn(),
    mockRouterReplace: vi.fn(),
  }))

vi.mock('../../actions/finish', () => ({
  finishQuizSession: (...args: unknown[]) => mockFinishQuizSession(...args),
}))

vi.mock('../../actions/saved-quiz', () => ({
  saveQuizForLater: (...args: unknown[]) => mockSaveQuizForLater(...args),
}))
vi.mock('../_utils/quiz-device-id', () => ({ getQuizDeviceId: () => DEVICE_ID }))
vi.mock('../../actions/discard', () => ({
  discardQuiz: (...args: unknown[]) => mockDiscardQuiz(...args),
}))

const { mockClearActiveSession } = vi.hoisted(() => ({
  mockClearActiveSession: vi.fn(),
}))

// The auth probe is outside the app.
const { mockClassify } = vi.hoisted(() => ({ mockClassify: vi.fn() }))
vi.mock('../_utils/classify-failure', () => ({
  classifyFailure: mockClassify,
  linkIsDown: async () => false,
}))

vi.mock('../_utils/quiz-session-storage', () => ({
  clearActiveSessionIfCurrent: mockClearActiveSession,
}))

// ---- Subject under test ---------------------------------------------------

import { reportUrl } from '@/lib/constants/report-paths'
import {
  _resetRunnerExit,
  isRunnerExiting,
  resetRunnerExit,
  runnerToken,
} from '../_utils/runner-exit'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import {
  handleDiscardSession,
  handleSaveSession,
  handleSubmitSession,
  submitQuizSession,
} from './quiz-submit'

// ---- Fixtures -------------------------------------------------------------

const SESSION_ID = '00000000-0000-4000-a000-000000000001'
const Q1_ID = '00000000-0000-4000-a000-000000000011'
const Q2_ID = '00000000-0000-4000-a000-000000000022'
const DEVICE_ID = '00000000-0000-4000-a000-0000000000d1'
const USER_ID = 'test-user-id'

function makeAnswers(
  entries: Array<
    [
      string,
      {
        selectedOptionId?: string
        responseText?: string
        blankAnswers?: { index: number; text: string }[]
        order?: string[]
        mapping?: { zoneId: string; labelId: string }[]
        responseTimeMs: number
      },
    ]
  >,
) {
  return new Map(entries)
}

const TWO_ANSWERS = makeAnswers([
  [Q1_ID, { selectedOptionId: 'opt-a', responseTimeMs: 1500 }],
  [Q2_ID, { selectedOptionId: 'opt-c', responseTimeMs: 2000 }],
])

function makeRouter() {
  return { replace: mockRouterReplace }
}

// ---- Lifecycle -----------------------------------------------------------

beforeEach(() => {
  _resetSessionTakeover()
  vi.resetAllMocks()
  _resetRunnerExit()
  mockFinishQuizSession.mockResolvedValue({ success: true })
})

// ---- submitQuizSession ---------------------------------------------------

describe('submitQuizSession', () => {
  it('finishes the session on the server for this device and returns success', async () => {
    const result = await submitQuizSession(SESSION_ID, USER_ID)

    expect(result).toEqual({ success: true })
    expect(mockFinishQuizSession).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      deviceId: DEVICE_ID,
    })
  })

  it('returns the action error and keeps the session when the finish fails', async () => {
    mockFinishQuizSession.mockResolvedValue({ success: false, error: 'session not found' })

    const result = await submitQuizSession(SESSION_ID, USER_ID)

    expect(result).toEqual({ success: false, error: 'session not found' })
    expect(mockClearActiveSession).not.toHaveBeenCalled()
    expect(mockDiscardQuiz).not.toHaveBeenCalled()
  })

  it('flags the session as taken over when another device holds it', async () => {
    mockFinishQuizSession.mockResolvedValue({
      success: false,
      error: PROGRESS_ERROR_MESSAGES.session_taken_over,
    })

    await submitQuizSession(SESSION_ID, USER_ID)

    expect(isTakenOver(SESSION_ID)).toBe(true)
    expect(mockClearActiveSession).not.toHaveBeenCalled()
  })

  it('says that the server has a fault when the finish throws unexpectedly', async () => {
    mockFinishQuizSession.mockRejectedValue(new Error('network error'))

    const result = await submitQuizSession(SESSION_ID, USER_ID)

    expect(result).toEqual({
      success: false,
      error: 'The server has a fault. Wait a moment and press the button again.',
    })
    expect(mockClearActiveSession).not.toHaveBeenCalled()
  })

  it('clears the active session from localStorage after a successful finish', async () => {
    await submitQuizSession(SESSION_ID, USER_ID)

    expect(mockClearActiveSession).toHaveBeenCalledWith(USER_ID, SESSION_ID)
    expect(mockClearActiveSession).toHaveBeenCalledTimes(1)
  })
})

// ---- handleSubmitSession -------------------------------------------------

describe('handleSubmitSession', () => {
  function makeOpts(overrides?: Partial<Parameters<typeof handleSubmitSession>[0]>) {
    return {
      userId: USER_ID,
      sessionId: SESSION_ID,
      answers: TWO_ANSWERS,
      router: makeRouter() as never,
      setSubmitting: vi.fn(),
      setError: vi.fn(),
      onSuccess: vi.fn(),
      ...overrides,
    }
  }

  it('shows an error and lets the student retry when a practice quiz has no answers', async () => {
    const opts = makeOpts({ answers: new Map() })
    await handleSubmitSession(opts)
    expect(opts.setError).toHaveBeenCalledWith('No answers to submit.')
    expect(opts.setSubmitting).toHaveBeenCalledWith(false)
    expect(mockFinishQuizSession).not.toHaveBeenCalled()
  })

  it('navigates to the report page after a successful finish', async () => {
    const opts = makeOpts()
    await handleSubmitSession(opts)
    expect(opts.onSuccess).toHaveBeenCalledTimes(1)
    expect(opts.router.replace).toHaveBeenCalledWith(`/app/quiz/report?session=${SESSION_ID}`)
    expect(opts.setError).toHaveBeenCalledWith(null)
  })

  it('releases the leave guards before navigating to the report', async () => {
    const opts = makeOpts()
    vi.mocked(opts.router.replace).mockImplementation(() => {
      expect(isRunnerExiting()).toBe(true)
    })
    await handleSubmitSession(opts)
    expect(opts.router.replace).toHaveBeenCalledTimes(1)
  })

  it('navigates to /app/internal-exam/report after a successful internal-exam finish', async () => {
    const opts = makeOpts({ isExam: true, examMode: 'internal_exam' })
    await handleSubmitSession(opts)
    expect(opts.router.replace).toHaveBeenCalledWith(
      `/app/internal-exam/report?session=${SESSION_ID}`,
    )
  })

  // 3.18 AC 28: a finish on an already-ended (invigilator-ended) session succeeds and lands on the report.
  it('replaces to the internal-exam report once and fires onSuccess when the finish replays on an ended session', async () => {
    mockFinishQuizSession.mockResolvedValue({ success: true })
    const opts = makeOpts({ isExam: true, examMode: 'internal_exam', answers: new Map() })
    await handleSubmitSession(opts)
    expect(opts.router.replace).toHaveBeenCalledTimes(1)
    expect(opts.router.replace).toHaveBeenCalledWith(
      `/app/internal-exam/report?session=${SESSION_ID}`,
    )
    expect(opts.onSuccess).toHaveBeenCalledTimes(1)
  })

  it('navigates to /app/vfr-rt/report after a successful VFR RT exam finish', async () => {
    const opts = makeOpts({ isExam: true, examMode: 'vfr_rt_exam' })
    await handleSubmitSession(opts)
    expect(opts.router.replace).toHaveBeenCalledWith(`/app/vfr-rt/report?session=${SESSION_ID}`)
  })

  it('finishes an exam with no answers so the student lands on a 0% report', async () => {
    const opts = makeOpts({ answers: new Map(), isExam: true, examMode: 'internal_exam' })
    await handleSubmitSession(opts)
    expect(mockFinishQuizSession).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      deviceId: DEVICE_ID,
    })
    expect(opts.onSuccess).toHaveBeenCalledTimes(1)
    expect(opts.router.replace).toHaveBeenCalledWith(
      `/app/internal-exam/report?session=${SESSION_ID}`,
    )
    expect(mockDiscardQuiz).not.toHaveBeenCalled()
  })

  it('keeps the session, shows the error and lets the student retry when the finish fails', async () => {
    mockFinishQuizSession.mockResolvedValue({ success: false, error: 'session discarded' })
    const opts = makeOpts({ isExam: true, examMode: 'internal_exam' })
    await handleSubmitSession(opts)
    expect(opts.setError).toHaveBeenCalledWith('session discarded')
    expect(opts.setSubmitting).toHaveBeenLastCalledWith(false)
    expect(opts.onSuccess).not.toHaveBeenCalled()
    expect(opts.router.replace).not.toHaveBeenCalled()
    expect(mockDiscardQuiz).not.toHaveBeenCalled()
    expect(isRunnerExiting()).toBe(false)
    expect(mockClearActiveSession).not.toHaveBeenCalled()
  })

  it('shows loading state before finishing', async () => {
    const setSubmittingOrder: boolean[] = []
    const setErrorOrder: Array<string | null> = []
    const opts = makeOpts({
      setSubmitting: vi.fn((v: boolean) => setSubmittingOrder.push(v)),
      setError: vi.fn((e: string | null) => setErrorOrder.push(e)),
    })
    await handleSubmitSession(opts)
    expect(setSubmittingOrder[0]).toBe(true)
    expect(setErrorOrder[0]).toBeNull()
  })
})

// ---- handleSaveSession ---------------------------------------------------

describe('handleSaveSession', () => {
  function makeOpts(overrides?: Partial<Parameters<typeof handleSaveSession>[0]>) {
    return {
      userId: USER_ID,
      sessionId: SESSION_ID,
      router: makeRouter() as never,
      setSubmitting: vi.fn(),
      setError: vi.fn(),
      ...overrides,
    }
  }

  beforeEach(() => {
    mockSaveQuizForLater.mockResolvedValue({ success: true })
  })

  it('shows loading state before saving', async () => {
    const opts = makeOpts()
    await handleSaveSession(opts)
    expect(opts.setSubmitting).toHaveBeenCalledWith(true)
    expect(opts.setError).toHaveBeenCalledWith(null)
  })

  it('flags the session as taken over and stays on the quiz when another device holds it', async () => {
    mockSaveQuizForLater.mockResolvedValue({
      success: false,
      error: PROGRESS_ERROR_MESSAGES.session_taken_over,
    })
    const opts = makeOpts()

    await handleSaveSession(opts)

    expect(isTakenOver(SESSION_ID)).toBe(true)
    expect(opts.router.replace).not.toHaveBeenCalled()
  })

  it('parks the server session with this device id', async () => {
    await handleSaveSession(makeOpts())
    expect(mockSaveQuizForLater).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      deviceId: DEVICE_ID,
    })
  })

  it('clears the active session and returns to the quiz list on success', async () => {
    const opts = makeOpts()
    await handleSaveSession(opts)
    expect(mockClearActiveSession).toHaveBeenCalledWith(USER_ID, SESSION_ID)
    expect(mockRouterReplace).toHaveBeenCalledWith('/app/quiz')
    expect(opts.setError).not.toHaveBeenCalledWith(expect.any(String))
  })

  it('returns to the quiz list without a leave warning', async () => {
    let exitingAtNav: boolean | undefined
    mockRouterReplace.mockImplementation(() => {
      exitingAtNav = isRunnerExiting()
    })
    await handleSaveSession(makeOpts())
    expect(exitingAtNav).toBe(true)
  })

  it('keeps the leave guards armed when the save is refused', async () => {
    mockSaveQuizForLater.mockResolvedValue({ success: false, error: 'Not allowed' })
    await handleSaveSession(makeOpts())
    expect(isRunnerExiting()).toBe(false)
  })

  it('shows the error and stops loading when the save is refused', async () => {
    mockSaveQuizForLater.mockResolvedValue({ success: false, error: 'Not allowed' })
    const opts = makeOpts()
    await handleSaveSession(opts)
    expect(opts.setError).toHaveBeenCalledWith('Not allowed')
    expect(opts.setSubmitting).toHaveBeenLastCalledWith(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(mockClearActiveSession).not.toHaveBeenCalled()
  })

  it('says that the server has a fault and stays on the page when the save throws', async () => {
    mockSaveQuizForLater.mockRejectedValue(new Error('network error'))
    const opts = makeOpts()
    await handleSaveSession(opts)
    expect(opts.setError).toHaveBeenCalledWith(
      'The server has a fault. Wait a moment and press the button again.',
    )
    expect(opts.setSubmitting).toHaveBeenLastCalledWith(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(mockClearActiveSession).not.toHaveBeenCalled()
  })
})

// ---- handleDiscardSession ------------------------------------------------

describe('handleDiscardSession', () => {
  function makeOpts(overrides?: Partial<Parameters<typeof handleDiscardSession>[0]>) {
    return {
      userId: USER_ID,
      sessionId: SESSION_ID,
      router: makeRouter() as never,
      setSubmitting: vi.fn(),
      setError: vi.fn(),
      ...overrides,
    }
  }

  it('shows loading state before discarding', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: true })
    const opts = makeOpts()
    await handleDiscardSession(opts)
    expect(opts.setSubmitting).toHaveBeenCalledWith(true)
    expect(opts.setError).toHaveBeenCalledWith(null)
  })

  it('navigates to quiz page after discarding', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: true })
    const opts = makeOpts()
    await handleDiscardSession(opts)
    expect(opts.router.replace).toHaveBeenCalledWith('/app/quiz')
  })

  it('releases the leave guards before returning to the list after a discard', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: true })
    let exitingAtNav: boolean | undefined
    mockRouterReplace.mockImplementation(() => {
      exitingAtNav = isRunnerExiting()
    })
    await handleDiscardSession(makeOpts())
    expect(exitingAtNav).toBe(true)
  })

  it('keeps the leave guards armed when the discard fails', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: false, error: 'already discarded' })
    await handleDiscardSession(makeOpts())
    expect(isRunnerExiting()).toBe(false)
  })

  it('shows error and stops loading when discard fails', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: false, error: 'already discarded' })
    const opts = makeOpts()
    await handleDiscardSession(opts)
    expect(opts.setError).toHaveBeenCalledWith('already discarded')
    expect(opts.setSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('shows error and stops loading when discard throws unexpectedly', async () => {
    mockDiscardQuiz.mockRejectedValue(new Error('network failure'))
    const opts = makeOpts()
    await handleDiscardSession(opts)
    expect(opts.setError).toHaveBeenCalledWith(
      'The server has a fault. Wait a moment and press the button again.',
    )
    expect(opts.setSubmitting).toHaveBeenLastCalledWith(false)
  })
})

// ---- discardQuizSession — clearActiveSessionIfCurrent calls -----------------------

describe('discardQuizSession', () => {
  it('clears active session before calling the discard Server Action', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: true })
    const mockRouter = { replace: mockRouterReplace }

    await import('./quiz-submit').then(({ discardQuizSession }) =>
      discardQuizSession(SESSION_ID, mockRouter as never, USER_ID),
    )

    expect(mockClearActiveSession).toHaveBeenCalledWith(USER_ID, SESSION_ID)
    expect(mockClearActiveSession).toHaveBeenCalledTimes(1)
  })

  it('clears active session even when the discard Server Action fails', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: false, error: 'already discarded' })
    const mockRouter = { replace: mockRouterReplace }

    await import('./quiz-submit').then(({ discardQuizSession }) =>
      discardQuizSession(SESSION_ID, mockRouter as never, USER_ID),
    )

    // clearActiveSessionIfCurrent is called before the Server Action — discard intent is respected
    expect(mockClearActiveSession).toHaveBeenCalledWith(USER_ID, SESSION_ID)
    expect(mockClearActiveSession).toHaveBeenCalledTimes(1)
  })
})

// ---- late exit from an unmounted runner -------------------------------------

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function exitOpts() {
  return {
    userId: USER_ID,
    sessionId: SESSION_ID,
    router: makeRouter() as never,
    setSubmitting: vi.fn(),
    setError: vi.fn(),
  }
}

describe('exit paths after the runner unmounts', () => {
  it('does not mark exit or navigate when the runner unmounts while the save is in flight', async () => {
    const gate = deferred<{ success: boolean }>()
    mockSaveQuizForLater.mockReturnValue(gate.promise)
    const run = handleSaveSession(exitOpts())
    resetRunnerExit()
    gate.resolve({ success: true })
    await run
    expect(isRunnerExiting()).toBe(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('does not mark exit or navigate when the runner unmounts while the discard is in flight', async () => {
    const gate = deferred<{ success: boolean }>()
    mockDiscardQuiz.mockReturnValue(gate.promise)
    const run = handleDiscardSession(exitOpts())
    resetRunnerExit()
    gate.resolve({ success: true })
    await run
    expect(isRunnerExiting()).toBe(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('does not mark exit, call onSuccess or navigate when the runner unmounts while the finish is in flight', async () => {
    const gate = deferred<{ success: boolean }>()
    mockFinishQuizSession.mockReturnValue(gate.promise)
    const onSuccess = vi.fn()
    const run = handleSubmitSession({ ...exitOpts(), answers: TWO_ANSWERS, onSuccess })
    resetRunnerExit()
    gate.resolve({ success: true })
    await run
    expect(isRunnerExiting()).toBe(false)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('skips the save exit when the caller passes a token taken before the unmount', async () => {
    mockSaveQuizForLater.mockResolvedValue({ success: true })
    const token = runnerToken()
    resetRunnerExit()
    await handleSaveSession({ ...exitOpts(), token })
    expect(isRunnerExiting()).toBe(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('skips the discard exit when the caller passes a token taken before the unmount', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: true })
    const token = runnerToken()
    resetRunnerExit()
    await handleDiscardSession({ ...exitOpts(), token })
    expect(isRunnerExiting()).toBe(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('skips the submit exit when the caller passes a token taken before the unmount', async () => {
    const onSuccess = vi.fn()
    const token = runnerToken()
    resetRunnerExit()
    await handleSubmitSession({ ...exitOpts(), answers: TWO_ANSWERS, onSuccess, token })
    expect(isRunnerExiting()).toBe(false)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('still reports success from discardQuizSession when the runner is gone', async () => {
    const gate = deferred<{ success: boolean }>()
    mockDiscardQuiz.mockReturnValue(gate.promise)
    const { discardQuizSession } = await import('./quiz-submit')
    const run = discardQuizSession(SESSION_ID, makeRouter() as never, USER_ID)
    resetRunnerExit()
    gate.resolve({ success: true })
    await expect(run).resolves.toEqual({ success: true })
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('navigates normally when the runner stays mounted', async () => {
    mockSaveQuizForLater.mockResolvedValue({ success: true })
    await handleSaveSession({ ...exitOpts(), token: runnerToken() })
    expect(mockRouterReplace).toHaveBeenCalledWith('/app/quiz')
  })
})

// ---- takeover refusals ----------------------------------------------------

describe('takeover refusals', () => {
  const TAKEOVER = PROGRESS_ERROR_MESSAGES.session_taken_over

  beforeEach(() => {
    _resetSessionTakeover()
  })

  function submitOpts() {
    return {
      userId: USER_ID,
      sessionId: SESSION_ID,
      answers: TWO_ANSWERS,
      router: makeRouter() as never,
      setSubmitting: vi.fn(),
      setError: vi.fn(),
      onSuccess: vi.fn(),
    }
  }

  function saveOpts() {
    return {
      userId: USER_ID,
      sessionId: SESSION_ID,
      router: makeRouter() as never,
      setSubmitting: vi.fn(),
      setError: vi.fn(),
    }
  }

  it('does not show the takeover copy as a submit error when the finish is refused', async () => {
    mockFinishQuizSession.mockResolvedValue({ success: false, error: TAKEOVER })
    const opts = submitOpts()
    await handleSubmitSession(opts)
    expect(opts.setError).not.toHaveBeenCalledWith(TAKEOVER)
    expect(opts.setSubmitting).toHaveBeenLastCalledWith(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('does not surface the takeover copy when a late claim clears the takeover after a refused finish', async () => {
    mockFinishQuizSession.mockResolvedValue({ success: false, error: TAKEOVER })
    const opts = submitOpts()
    await handleSubmitSession(opts)
    clearTakenOver(SESSION_ID)
    expect(opts.setError).not.toHaveBeenCalledWith(TAKEOVER)
  })

  it('does not show the takeover copy as an error when save-for-later is refused', async () => {
    mockSaveQuizForLater.mockResolvedValue({ success: false, error: TAKEOVER })
    const opts = saveOpts()
    await handleSaveSession(opts)
    expect(opts.setError).not.toHaveBeenCalledWith(TAKEOVER)
    expect(opts.setSubmitting).toHaveBeenLastCalledWith(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('flags the session as taken over, without an error text, when this device may not discard it', async () => {
    mockDiscardQuiz.mockResolvedValue({ success: false, error: TAKEOVER })
    const opts = saveOpts()

    await handleDiscardSession(opts)

    expect(mockDiscardQuiz).toHaveBeenCalledWith({ sessionId: SESSION_ID, deviceId: DEVICE_ID })
    expect(isTakenOver(SESSION_ID)).toBe(true)
    expect(opts.setError).not.toHaveBeenCalledWith(TAKEOVER)
    expect(opts.setSubmitting).toHaveBeenLastCalledWith(false)
    expect(mockRouterReplace).not.toHaveBeenCalled()
  })

  it('still shows a non-takeover finish failure unchanged', async () => {
    mockFinishQuizSession.mockResolvedValue({ success: false, error: 'Not allowed' })
    const opts = submitOpts()
    await handleSubmitSession(opts)
    expect(opts.setError).toHaveBeenCalledWith('Not allowed')
  })

  it('still shows a non-takeover save failure unchanged', async () => {
    mockSaveQuizForLater.mockResolvedValue({ success: false, error: 'Not allowed' })
    const opts = saveOpts()
    await handleSaveSession(opts)
    expect(opts.setError).toHaveBeenCalledWith('Not allowed')
  })
})

// ---- the submit after the time is over -------------------------------------

describe('handleSubmitSession after the time is over', () => {
  function submitAtTimeOver(check: 'over' | 'running' | 'ended') {
    const calls = { setSubmitting: vi.fn(), setError: vi.fn(), onSuccess: vi.fn() }
    const done = handleSubmitSession({
      userId: USER_ID,
      sessionId: SESSION_ID,
      answers: TWO_ANSWERS,
      router: makeRouter() as never,
      isExam: true,
      examMode: 'internal_exam',
      timeOver: true,
      confirmTimeOver: async () => check,
      ...calls,
    })
    return { done, ...calls }
  }

  beforeEach(() => _resetWithReconnect())

  it('sends the finish when the server says that the time is over', async () => {
    const run = submitAtTimeOver('over')
    await run.done

    expect(mockFinishQuizSession).toHaveBeenCalledTimes(1)
    expect(mockRouterReplace).toHaveBeenCalledWith(reportUrl('internal_exam', SESSION_ID))
  })

  it('submits nothing and shows no error when the exam still runs', async () => {
    const run = submitAtTimeOver('running')
    await run.done

    expect(mockFinishQuizSession).not.toHaveBeenCalled()
    expect(mockClearActiveSession).not.toHaveBeenCalled()
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(run.onSuccess).not.toHaveBeenCalled()
    expect(run.setError).toHaveBeenLastCalledWith(null)
    expect(run.setSubmitting).toHaveBeenLastCalledWith(false)
  })

  it('opens the report without a finish when the attempt has already ended', async () => {
    const run = submitAtTimeOver('ended')
    await run.done

    expect(mockFinishQuizSession).not.toHaveBeenCalled()
    expect(mockRouterReplace).toHaveBeenCalledWith(reportUrl('internal_exam', SESSION_ID))
  })
})

describe('the text for a call that broke', () => {
  const UNREACHABLE =
    'The server could not be reached. Check your internet and press the button again.'

  it.each([
    ['submit', mockFinishQuizSession, handleSubmitSession],
    ['save for later', mockSaveQuizForLater, handleSaveSession],
    ['discard', mockDiscardQuiz, handleDiscardSession],
  ])('says on %s that the server could not be reached', async (_name, action, handler) => {
    action.mockRejectedValue(new TypeError('Failed to fetch'))
    const setError = vi.fn()

    await handler({
      userId: USER_ID,
      sessionId: SESSION_ID,
      answers: TWO_ANSWERS,
      router: makeRouter() as never,
      setSubmitting: vi.fn(),
      setError,
      onSuccess: vi.fn(),
    })

    expect(setError).toHaveBeenLastCalledWith(UNREACHABLE)
  })

  it.each([
    ['submit', mockFinishQuizSession, handleSubmitSession],
    ['save for later', mockSaveQuizForLater, handleSaveSession],
    ['discard', mockDiscardQuiz, handleDiscardSession],
  ])('says on %s that the server has a fault', async (_name, action, handler) => {
    action.mockRejectedValue(new Error('500'))
    const setError = vi.fn()

    await handler({
      userId: USER_ID,
      sessionId: SESSION_ID,
      answers: TWO_ANSWERS,
      router: makeRouter() as never,
      setSubmitting: vi.fn(),
      setError,
      onSuccess: vi.fn(),
    })

    expect(setError).toHaveBeenLastCalledWith(
      'The server has a fault. Wait a moment and press the button again.',
    )
  })
})
