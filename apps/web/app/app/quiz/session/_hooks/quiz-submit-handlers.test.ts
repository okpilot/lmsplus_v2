import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerInput } from '@/lib/test-support/answer-input'
import { createMockRouter } from '@/lib/test-support/mock-router'
import type { DraftAnswer } from '../../types'

// ---- Mocks ----------------------------------------------------------------

const { mockHandleSubmitSession, mockHandleSaveSession, mockHandleDiscardSession } = vi.hoisted(
  () => ({
    mockHandleSubmitSession: vi.fn(),
    mockHandleSaveSession: vi.fn(),
    mockHandleDiscardSession: vi.fn(),
  }),
)

const { mockResend, mockIsTakenOver, mockGetStatus } = vi.hoisted(() => ({
  mockResend: vi.fn(),
  mockIsTakenOver: vi.fn(),
  mockGetStatus: vi.fn(),
}))

vi.mock('../_utils/progress-sync-saves', () => ({
  resendUnsavedAnswers: (...a: unknown[]) => mockResend(...a),
}))
vi.mock('../_utils/session-takeover', () => ({
  isTakenOver: (...a: unknown[]) => mockIsTakenOver(...a),
}))
vi.mock('../_utils/connection-state', () => ({
  getConnectionStatus: () => mockGetStatus(),
}))

vi.mock('../_utils/with-reconnect', () => ({ whenQueueIdle: () => Promise.resolve() }))

vi.mock('./quiz-submit', () => ({
  handleSubmitSession: (...args: unknown[]) => mockHandleSubmitSession(...args),
  handleSaveSession: (...args: unknown[]) => mockHandleSaveSession(...args),
  handleDiscardSession: (...args: unknown[]) => mockHandleDiscardSession(...args),
}))

// ---- Subject under test ---------------------------------------------------

import { _resetUnsavedAnswers, settleAnswerSend, trackAnswerSend } from '../_utils/unsaved-answers'

import {
  buildHandleDiscard,
  buildHandleSave,
  buildHandleSubmit,
  buildSharedFor,
  NAV_FALLBACK_MS,
} from './quiz-submit-handlers'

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

function makeBaseDeps(overrides: Partial<Parameters<typeof buildSharedFor>[0]> = {}) {
  return {
    userId: USER_ID,
    sessionId: SESSION_ID,
    router: createMockRouter(),
    setPendingAction: vi.fn(),
    setError: vi.fn(),
    submitted: { current: false },
    inFlight: { current: false },
    ...overrides,
  }
}

/** A failed answer save left after the re-send; `accepted` marks a send of an answer the server holds. */
function seedFailed(questionId: string, accepted = false) {
  const input = answerInput({ questionId, answer: { selectedOptionId: 'a' } })
  trackAnswerSend({ sessionId: SESSION_ID, questionId, input, accepted })
  settleAnswerSend({ sessionId: SESSION_ID, questionId, input, settled: false })
}

beforeEach(() => {
  vi.resetAllMocks()
  _resetUnsavedAnswers()
  mockLocationAssign.mockReset()
  mockResend.mockResolvedValue(undefined)
  mockIsTakenOver.mockReturnValue(false)
  mockGetStatus.mockReturnValue('ok')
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
      answersRef: {
        current: new Map<string, DraftAnswer>([
          ['q1', { selectedOptionId: 'a', responseTimeMs: 1 }],
        ]),
      },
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
    const answers = new Map<string, DraftAnswer>([
      ['q1', { selectedOptionId: 'a', responseTimeMs: 1 }],
      ['q2', { selectedOptionId: 'b', responseTimeMs: 2 }],
    ])
    const deps = makeSubmitDeps({ answersRef: { current: answers } })
    await buildHandleSubmit(deps)()
    const call = mockHandleSubmitSession.mock.calls[0]?.[0] as { answers: Map<string, DraftAnswer> }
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

describe('buildHandleSubmit with unsaved answers', () => {
  const UNSAVED = 'Some answers have not saved yet. Check your connection and try again.'
  const makeDeps = () => ({
    ...makeBaseDeps(),
    answersRef: { current: new Map<string, DraftAnswer>() },
    navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
    setShowFinishDialog: vi.fn(),
  })

  it('shows the unsaved-answers error, does not submit and lets Finish be pressed again', async () => {
    seedFailed('q1')
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
    expect(deps.setPendingAction).toHaveBeenLastCalledWith(null)
    expect(deps.inFlight.current).toBe(false)
  })

  it('submits when every failed answer re-sends', async () => {
    await buildHandleSubmit(makeDeps())()
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('shows no error when the session was taken over, and still does not submit', async () => {
    seedFailed('q1')
    mockIsTakenOver.mockReturnValue(true)
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(null)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('shows no error when signed out, and still does not submit', async () => {
    seedFailed('q1')
    mockGetStatus.mockReturnValue('signed-out')
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(null)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })
})

const REJECTED = {
  outcome: 'rejected',
  seq: 1,
  refusal: { reason: 'r', sameResult: false },
} as const

describe('buildHandleSubmit with a rejected re-sent answer', () => {
  const makeDeps = () => ({
    ...makeBaseDeps({ onEnd: vi.fn() }),
    answersRef: { current: new Map<string, DraftAnswer>() },
    navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
    setShowFinishDialog: vi.fn(),
  })

  it('puts the stored answer back for the rejected answer and stops with the server message', async () => {
    mockResend.mockImplementation(
      async (o: {
        onMappedError: (m: string) => void
        onEnd: (id: string, r: typeof REJECTED) => void
      }) => {
        o.onMappedError('This answer could not be saved. Please review it and try again.')
        o.onEnd('q1', REJECTED)
      },
    )
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(deps.onEnd).toHaveBeenCalledWith('q1', REJECTED)
    expect(deps.setError).toHaveBeenLastCalledWith(
      'This answer could not be saved. Please review it and try again.',
    )
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('puts the stored answer back before Finish goes on to submit', async () => {
    const deps = makeDeps()
    mockResend.mockImplementation(
      async (o: { onEnd: (id: string, r: typeof REJECTED) => void }) => {
        o.onEnd('q1', REJECTED)
      },
    )
    mockHandleSubmitSession.mockImplementation(async () => {
      expect(deps.onEnd).toHaveBeenCalledWith('q1', REJECTED)
    })
    await buildHandleSubmit(deps)()
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
    expect(deps.onEnd).toHaveBeenCalledTimes(1)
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

describe('buildHandleSave with unsaved answers', () => {
  const UNSAVED = 'Some answers have not saved yet. Check your connection and try again.'

  it('shows the unsaved-answers error, does not save the quiz and clears the pending state', async () => {
    seedFailed('q1')
    const deps = makeBaseDeps()
    await buildHandleSave(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
    expect(deps.setPendingAction).toHaveBeenLastCalledWith(null)
  })

  it("shows the server's message when the re-send got one", async () => {
    mockResend.mockImplementation(async (o: { onMappedError: (m: string) => void }) => {
      o.onMappedError('This session has already ended.')
    })
    const deps = makeBaseDeps()
    await buildHandleSave(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith('This session has already ended.')
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
  })

  it('shows the message and does not save the quiz when the re-send settles but reported one', async () => {
    mockResend.mockImplementation(async (o: { onMappedError: (m: string) => void }) => {
      o.onMappedError('This answer could not be saved. Please review it and try again.')
    })
    const deps = makeBaseDeps()
    await buildHandleSave(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(
      'This answer could not be saved. Please review it and try again.',
    )
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
    expect(deps.setPendingAction).toHaveBeenLastCalledWith(null)
  })

  it('shows no error when the session was taken over, and still does not save', async () => {
    seedFailed('q1')
    mockIsTakenOver.mockReturnValue(true)
    const deps = makeBaseDeps()
    await buildHandleSave(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(null)
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
  })

  it('shows no error when signed out, and still does not save', async () => {
    seedFailed('q1')
    mockGetStatus.mockReturnValue('signed-out')
    const deps = makeBaseDeps()
    await buildHandleSave(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(null)
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
  })

  it('saves the quiz when every failed answer re-sends', async () => {
    await buildHandleSave(makeBaseDeps())()
    expect(mockHandleSaveSession).toHaveBeenCalledTimes(1)
  })
})

describe('buildHandleSave with a rejected re-sent answer', () => {
  it('puts the stored answer back for the rejected answer', async () => {
    mockResend.mockImplementation(
      async (o: { onEnd: (id: string, r: typeof REJECTED) => void }) => {
        o.onEnd('q1', REJECTED)
      },
    )
    const onEnd = vi.fn()
    await buildHandleSave(makeBaseDeps({ onEnd }))()
    expect(onEnd).toHaveBeenCalledWith('q1', REJECTED)
    expect(mockHandleSaveSession).toHaveBeenCalledTimes(1)
  })
})

describe('Finish and Save for Later after a failed send of an accepted answer', () => {
  const UNSAVED = 'Some answers have not saved yet. Check your connection and try again.'
  const makeDeps = () => ({
    ...makeBaseDeps(),
    answersRef: { current: new Map<string, DraftAnswer>() },
    navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
    setShowFinishDialog: vi.fn(),
  })

  it('goes ahead when only an accepted send failed', async () => {
    seedFailed('q1', true)
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(mockResend).toHaveBeenCalledTimes(1)
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
    expect(deps.setError).not.toHaveBeenCalledWith(UNSAVED)
  })

  it('stops when a first-time answer failed next to the accepted one', async () => {
    seedFailed('q1', true)
    seedFailed('q2')
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('stops when the session was taken over', async () => {
    seedFailed('q1', true)
    mockIsTakenOver.mockReturnValue(true)
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(null)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('stops when signed out', async () => {
    seedFailed('q1', true)
    mockGetStatus.mockReturnValue('signed-out')
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(null)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('stops when a new answer replaced the accepted one and its save failed', async () => {
    seedFailed('q1', true)
    seedFailed('q1')
    const deps = makeDeps()
    await buildHandleSubmit(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('lets Save for Later go ahead when only an accepted send failed', async () => {
    seedFailed('q1', true)
    await buildHandleSave(makeBaseDeps())()
    expect(mockHandleSaveSession).toHaveBeenCalledTimes(1)
  })

  it('stops Save for Later when a first-time answer failed next to the accepted one', async () => {
    seedFailed('q1', true)
    seedFailed('q2')
    const deps = makeBaseDeps()
    await buildHandleSave(deps)()
    expect(deps.setError).toHaveBeenLastCalledWith(UNSAVED)
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
  })

  it.each([
    ['taken over', () => mockIsTakenOver.mockReturnValue(true)],
    ['signed out', () => mockGetStatus.mockReturnValue('signed-out')],
  ])('stops Save for Later when %s', async (_name, arrange) => {
    seedFailed('q1', true)
    arrange()
    await buildHandleSave(makeBaseDeps())()
    expect(mockHandleSaveSession).not.toHaveBeenCalled()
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

// ---- gate: busy, timeUp -------------------------------------------------------

function makeGate() {
  const submitted = { current: false }
  const inFlight = { current: false }
  const busy = { current: false }
  const timeUp = { current: false }
  return {
    submitted,
    inFlight,
    busy,
    timeUp,
    blocked: () => submitted.current || inFlight.current || busy.current || timeUp.current,
  }
}

describe('gate.busy', () => {
  it.each(['submit', 'save', 'discard'] as const)('%s sets busy true, then false', (action) => {
    const gate = makeGate()
    const shared = buildSharedFor(makeBaseDeps({ gate }))(action)
    shared.setSubmitting(true)
    expect(gate.busy.current).toBe(true)
    shared.setSubmitting(false)
    expect(gate.busy.current).toBe(false)
  })
})

describe('gate.timeUp', () => {
  const makeDeps = (gate: ReturnType<typeof makeGate>, overrides = {}) => ({
    ...makeBaseDeps({ gate, inFlight: gate.inFlight, submitted: gate.submitted, ...overrides }),
    answersRef: { current: new Map<string, DraftAnswer>() },
    navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
    setShowFinishDialog: vi.fn(),
  })

  it('is set when the timer submit starts', async () => {
    const gate = makeGate()
    await buildHandleSubmit(makeDeps(gate))({ timeExpired: true })
    expect(gate.timeUp.current).toBe(true)
  })

  it('is set even when the timer submit finds another submit in flight', async () => {
    const gate = makeGate()
    gate.inFlight.current = true
    await buildHandleSubmit(makeDeps(gate))({ timeExpired: true })
    expect(gate.timeUp.current).toBe(true)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('stays false for the student Submit', async () => {
    const gate = makeGate()
    await buildHandleSubmit(makeDeps(gate))()
    expect(gate.timeUp.current).toBe(false)
  })
})

// ---- resendOrStop step order ----------------------------------------------------

describe('Submit step order', () => {
  /** A question that turns unknown while the re-send runs. */
  function turnsUnknown(overrides = {}) {
    let unknown = new Set<string>()
    mockResend.mockImplementation(async () => {
      unknown = new Set(['q1'])
    })
    return {
      ...makeBaseDeps({ unknownIds: () => unknown, ...overrides }),
      answersRef: { current: new Map<string, DraftAnswer>() },
      navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
      setShowFinishDialog: vi.fn(),
    }
  }

  it('stops silently when the session is out, even though a question turned unknown', async () => {
    seedFailed('q1')
    mockIsTakenOver.mockReturnValue(true)
    const deps = turnsUnknown()
    const result = await buildHandleSubmit(deps)()
    expect(result).toBeUndefined()
    expect(deps.setError).toHaveBeenLastCalledWith(null)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('lists a new unknown question with no message even when the server sent one', async () => {
    let unknown = new Set<string>()
    mockResend.mockImplementation(async (o: { onMappedError: (m: string) => void }) => {
      o.onMappedError('This session has already ended.')
      unknown = new Set(['q1'])
    })
    const deps = {
      ...makeBaseDeps({ unknownIds: () => unknown }),
      answersRef: { current: new Map<string, DraftAnswer>() },
      navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
      setShowFinishDialog: vi.fn(),
    }
    expect(await buildHandleSubmit(deps)()).toBe('listed')
    expect(deps.setError).toHaveBeenLastCalledWith(null)
    expect(mockHandleSubmitSession).not.toHaveBeenCalled()
  })

  it('does not list a question that was unknown before the press', async () => {
    const deps = {
      ...makeBaseDeps({ unknownIds: () => new Set(['q1']) }),
      answersRef: { current: new Map<string, DraftAnswer>() },
      navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
      setShowFinishDialog: vi.fn(),
    }
    expect(await buildHandleSubmit(deps)()).toBeUndefined()
    expect(mockHandleSubmitSession).toHaveBeenCalledTimes(1)
  })

  it('Save for Later never lists', async () => {
    const deps = turnsUnknown()
    expect(await buildHandleSave(deps)()).not.toBe('listed')
    expect(mockHandleSaveSession).toHaveBeenCalledTimes(1)
  })
})
