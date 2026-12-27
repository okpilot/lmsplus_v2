import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRouter } from '@/lib/test-support/mock-router'

// ---- Mocks ----------------------------------------------------------------

const { mockHandleSubmitSession, mockHandleSaveSession, mockHandleDiscardSession } = vi.hoisted(
  () => ({
    mockHandleSubmitSession: vi.fn(),
    mockHandleSaveSession: vi.fn(),
    mockHandleDiscardSession: vi.fn(),
  }),
)

const { mockWhenQueueIdle } = vi.hoisted(() => ({ mockWhenQueueIdle: vi.fn() }))

vi.mock('../_utils/with-reconnect', () => ({ whenQueueIdle: () => mockWhenQueueIdle() }))

vi.mock('./quiz-submit', () => ({
  handleSubmitSession: (...args: unknown[]) => mockHandleSubmitSession(...args),
  handleSaveSession: (...args: unknown[]) => mockHandleSaveSession(...args),
  handleDiscardSession: (...args: unknown[]) => mockHandleDiscardSession(...args),
}))

// ---- Subject under test ---------------------------------------------------

import { _resetConnectionState, setConnectionStatus } from '../_utils/connection-state'
import { _resetSessionTakeover, markTakenOver } from '../_utils/session-takeover'
import {
  buildHandleDiscard,
  buildHandleSave,
  buildHandleSubmit,
  buildSharedFor,
  NAV_FALLBACK_MS,
} from './quiz-submit-handlers'
import type { AnswerStore, RecordedAnswer } from './use-answer-engine'

// jsdom's window.location is not fully writable, so replace it with a mockable stub.
// Held in a named ref because a vi.fn() reached only via Object.defineProperty is not in
// Vitest's mock registry, so vi.resetAllMocks() does not clear it — reset it explicitly.
const mockLocationAssign = vi.fn()
Object.defineProperty(window, 'location', {
  configurable: true,
  value: { assign: mockLocationAssign },
})

// ---- Fixtures ---------------------------------------------------------------

const USER_ID = 'user-abc'
const SESSION_ID = 'sess-xyz'

function makeStore(answers: AnswerStore['answers'] = new Map()): AnswerStore {
  return { answers, refusals: new Map() }
}

function makeBaseDeps(overrides: Partial<Parameters<typeof buildHandleSave>[0]> = {}) {
  return {
    userId: USER_ID,
    sessionId: SESSION_ID,
    router: createMockRouter(),
    setPendingAction: vi.fn(),
    setError: vi.fn(),
    setStopped: vi.fn(),
    submitted: { current: false },
    inFlight: { current: false },
    storeRef: { current: makeStore() },
    ...overrides,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mockLocationAssign.mockReset()
  mockWhenQueueIdle.mockResolvedValue(undefined)
  _resetConnectionState()
  _resetSessionTakeover()
  mockHandleSubmitSession.mockResolvedValue(undefined)
  mockHandleSaveSession.mockResolvedValue(undefined)
  mockHandleDiscardSession.mockResolvedValue(undefined)
})

// ---- buildSharedFor — setSubmitting → pendingAction mapping ----------------

describe('buildSharedFor', () => {
  it('maps setSubmitting(true) to setPendingAction(action)', () => {
    const deps = makeBaseDeps()
    const sharedFor = buildSharedFor(deps)
    sharedFor('submit').setSubmitting(true)
    expect(deps.setPendingAction).toHaveBeenCalledWith('submit')
  })

  it('maps setSubmitting(false) to setPendingAction(null)', () => {
    const deps = makeBaseDeps()
    const sharedFor = buildSharedFor(deps)
    sharedFor('save').setSubmitting(false)
    expect(deps.setPendingAction).toHaveBeenCalledWith(null)
  })

  it('forwards router and setError from deps unchanged', () => {
    const deps = makeBaseDeps()
    const sharedFor = buildSharedFor(deps)
    const bundle = sharedFor('discard')
    expect(bundle.router).toBe(deps.router)
    expect(bundle.setError).toBe(deps.setError)
  })

  // ---- submit-only inFlight reset -------------------------------------------

  it('resets inFlight.current to false on a submit setSubmitting(false) when not yet submitted', () => {
    const deps = makeBaseDeps({ inFlight: { current: true }, submitted: { current: false } })
    const sharedFor = buildSharedFor(deps)
    sharedFor('submit').setSubmitting(false)
    expect(deps.inFlight.current).toBe(false)
  })

  it('does NOT reset inFlight.current on a submit setSubmitting(false) after success (submitted=true)', () => {
    const deps = makeBaseDeps({ inFlight: { current: true }, submitted: { current: true } })
    const sharedFor = buildSharedFor(deps)
    sharedFor('submit').setSubmitting(false)
    expect(deps.inFlight.current).toBe(true)
  })

  it('does NOT touch inFlight.current for a save action, even when setSubmitting(false)', () => {
    const deps = makeBaseDeps({ inFlight: { current: true }, submitted: { current: false } })
    const sharedFor = buildSharedFor(deps)
    sharedFor('save').setSubmitting(false)
    expect(deps.inFlight.current).toBe(true)
  })

  it('does NOT touch inFlight.current for a discard action, even when setSubmitting(false)', () => {
    const deps = makeBaseDeps({ inFlight: { current: true }, submitted: { current: false } })
    const sharedFor = buildSharedFor(deps)
    sharedFor('discard').setSubmitting(false)
    expect(deps.inFlight.current).toBe(true)
  })

  it('does not reset inFlight.current on setSubmitting(true) for submit', () => {
    const deps = makeBaseDeps({ inFlight: { current: true }, submitted: { current: false } })
    const sharedFor = buildSharedFor(deps)
    sharedFor('submit').setSubmitting(true)
    expect(deps.inFlight.current).toBe(true)
  })
})

// ---- buildHandleSubmit ------------------------------------------------------

describe('buildHandleSubmit', () => {
  function makeSubmitDeps(overrides = {}) {
    return {
      ...makeBaseDeps(),
      navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
      setShowFinishDialog: vi.fn(),
      ...overrides,
    }
  }

  it('delegates to handleSubmitSession with userId/sessionId', async () => {
    const deps = makeSubmitDeps()
    const handleSubmit = buildHandleSubmit(deps)
    await handleSubmit()
    const call = mockHandleSubmitSession.mock.calls[0]?.[0] as Record<string, unknown>
    expect(call.userId).toBe(USER_ID)
    expect(call.sessionId).toBe(SESSION_ID)
  })

  it('sends a vfr_rt_exam submit through handleSubmitSession with its exam mode', async () => {
    const deps = makeSubmitDeps({ examMode: 'vfr_rt_exam', isExam: true })
    await buildHandleSubmit(deps)()
    const call = mockHandleSubmitSession.mock.calls[0]?.[0] as Record<string, unknown>
    expect(call.examMode).toBe('vfr_rt_exam')
    expect(call.isExam).toBe(true)
    expect(call.sessionId).toBe(SESSION_ID)
  })

  it('is a no-op when inFlight is already true', async () => {
    const deps = makeSubmitDeps({ inFlight: { current: true } })
    const handleSubmit = buildHandleSubmit(deps)
    await handleSubmit()
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('is a no-op when already submitted', async () => {
    const deps = makeSubmitDeps({ submitted: { current: true } })
    const handleSubmit = buildHandleSubmit(deps)
    await handleSubmit()
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('submits the full answer map', async () => {
    const answers = new Map<string, RecordedAnswer>([
      ['q1', { selectedOptionId: 'a', responseTimeMs: 1, state: 'saved' }],
      ['q2', { selectedOptionId: 'b', responseTimeMs: 2, state: 'saved' }],
    ])
    const deps = makeSubmitDeps({ storeRef: { current: makeStore(answers) } })
    await buildHandleSubmit(deps)()
    const call = mockHandleSubmitSession.mock.calls[0]?.[0] as Pick<AnswerStore, 'answers'>
    expect([...call.answers.keys()]).toEqual(['q1', 'q2'])
  })

  it('closes the finish dialog and marks submitted when the session handler reports success', async () => {
    // Verifies the onSuccess callback wired inside buildHandleSubmit: it must set
    // submitted.current = true (terminal re-entry lock) AND call setShowFinishDialog(false)
    // so the dialog closes after a successful submit.
    const deps = makeSubmitDeps()
    mockHandleSubmitSession.mockImplementation(async (opts: { onSuccess: () => void }) => {
      opts.onSuccess()
    })
    const handleSubmit = buildHandleSubmit(deps)
    await handleSubmit()
    expect(deps.submitted.current).toBe(true)
    expect(deps.setShowFinishDialog).toHaveBeenCalledWith(false)
  })

  // ---- nav-fallback timer (#909 anti-stranding safeguard) ---------------------

  describe('nav-fallback timer', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('falls back to a hard navigation after the fallback delay when the soft redirect stalls', async () => {
      const deps = makeSubmitDeps()
      mockHandleSubmitSession.mockImplementation(async (opts: { onSuccess: () => void }) => {
        opts.onSuccess()
      })
      const handleSubmit = buildHandleSubmit(deps)
      await handleSubmit()
      vi.advanceTimersByTime(NAV_FALLBACK_MS)
      expect(mockLocationAssign).toHaveBeenCalledWith(`/app/quiz/report?session=${SESSION_ID}`)
    })

    it('hard-navigates to the internal-exam report when an exam soft redirect stalls', async () => {
      const deps = makeSubmitDeps({ examMode: 'internal_exam' })
      mockHandleSubmitSession.mockImplementation(async (opts: { onSuccess: () => void }) => {
        opts.onSuccess()
      })
      const handleSubmit = buildHandleSubmit(deps)
      await handleSubmit()
      vi.advanceTimersByTime(NAV_FALLBACK_MS)
      expect(mockLocationAssign).toHaveBeenCalledWith(
        `/app/internal-exam/report?session=${SESSION_ID}`,
      )
    })
  })
})

// ---- buildHandleSave ---------------------------------------------------------

describe('buildHandleSave', () => {
  it('delegates to handleSaveSession with userId/sessionId', async () => {
    const handleSave = buildHandleSave(makeBaseDeps())
    await handleSave()
    const call = mockHandleSaveSession.mock.calls[0]?.[0] as Record<string, unknown>
    expect(call.userId).toBe(USER_ID)
    expect(call.sessionId).toBe(SESSION_ID)
  })

  it('sends no answers or progress, because the server session already holds them', async () => {
    const handleSave = buildHandleSave(makeBaseDeps())
    await handleSave()
    const call = mockHandleSaveSession.mock.calls[0]?.[0] as Record<string, unknown>
    expect(call).not.toHaveProperty('answers')
    expect(call).not.toHaveProperty('questions')
  })
})

// ---- buildHandleDiscard -------------------------------------------------------

describe('buildHandleDiscard', () => {
  it('delegates to handleDiscardSession with userId/sessionId', async () => {
    const deps = makeBaseDeps()
    const handleDiscard = buildHandleDiscard(deps)
    await handleDiscard()
    const call = mockHandleDiscardSession.mock.calls[0]?.[0] as Record<string, unknown>
    expect(call.userId).toBe(USER_ID)
    expect(call.sessionId).toBe(SESSION_ID)
  })
})

// ---- An action stops during its wait -------------------------------------------

describe('an action that waits for the saves', () => {
  const PATHS = [
    ['submit', buildSubmit, mockHandleSubmitSession],
    ['save', buildHandleSave, mockHandleSaveSession],
    ['discard', buildHandleDiscard, mockHandleDiscardSession],
  ] as const
  const NEEDS_ANSWERS = PATHS.slice(0, 2)

  function buildSubmit(deps: ReturnType<typeof makeBaseDeps>, timeOver = false) {
    const navFallbackTimer = { current: null }
    const handle = buildHandleSubmit({ ...deps, navFallbackTimer, setShowFinishDialog: vi.fn() })
    return () => handle(timeOver)
  }

  /** Runs `during` while the queue is busy, then lets the queue end. */
  async function press(run: () => Promise<unknown>, during: () => void) {
    let endQueue = () => {}
    mockWhenQueueIdle.mockReturnValue(new Promise<void>((resolve) => (endQueue = resolve)))
    const done = run()
    during()
    endQueue()
    await done
  }

  const refuse = (deps: ReturnType<typeof makeBaseDeps>) => () => {
    deps.storeRef.current = { answers: new Map(), refusals: new Map([['q1', 'Reason']]) }
  }

  describe.each(PATHS)('%s', (_name, build, session) => {
    it.each(['offline', 'slow'] as const)(
      'stops for good when the status is %s',
      async (status) => {
        const deps = makeBaseDeps()
        await press(build(deps), () => {
          setConnectionStatus(status)
          setConnectionStatus('ok')
        })
        expect(session).not.toHaveBeenCalled()
        expect(deps.setPendingAction).toHaveBeenLastCalledWith(null)
        expect(deps.inFlight.current).toBe(false)

        await build(deps)()
        expect(session).toHaveBeenCalledTimes(1)
      },
    )
  })

  describe.each(NEEDS_ANSWERS)('%s', (_name, build, session) => {
    it('stops when an answer is refused, and the next press goes on', async () => {
      const deps = makeBaseDeps()
      await press(build(deps), refuse(deps))
      expect(session).not.toHaveBeenCalled()
      expect(deps.setPendingAction).toHaveBeenLastCalledWith(null)

      await build(deps)()
      expect(session).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['taken over', () => markTakenOver(SESSION_ID)],
      ['signed out', () => setConnectionStatus('signed-out')],
    ])('stops without a text when the session is %s', async (_label, end) => {
      const deps = makeBaseDeps()
      await press(build(deps), end)
      expect(session).not.toHaveBeenCalled()
      expect(deps.setError).toHaveBeenLastCalledWith(null)
    })
  })

  it('goes on after the time is over, also when offline and after a refusal', async () => {
    const deps = makeBaseDeps()
    await press(buildSubmit(deps, true), () => {
      setConnectionStatus('offline')
      refuse(deps)()
    })
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })
})
