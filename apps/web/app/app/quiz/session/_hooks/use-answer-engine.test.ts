// The answer engine, driven through the quiz state. Fake here:
// the Server Actions, the failure probe, the router and the pinned questions.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockCheck, mockCheckNonMc, mockSave, mockPosition, mockClaim, mockClassify } = vi.hoisted(
  () => ({
    mockCheck: vi.fn(),
    mockCheckNonMc: vi.fn(),
    mockSave: vi.fn(),
    mockPosition: vi.fn(),
    mockClaim: vi.fn(),
    mockClassify: vi.fn(),
  }),
)

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('../../actions/check-answer', () => ({
  checkAnswer: (...a: unknown[]) => mockCheck(...a),
}))
vi.mock('../../actions/check-non-mc-answer', () => ({
  checkNonMcAnswer: (...a: unknown[]) => mockCheckNonMc(...a),
}))
vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (...a: unknown[]) => mockSave(...a),
  saveQuizPosition: (...a: unknown[]) => mockPosition(...a),
  claimQuizSession: (...a: unknown[]) => mockClaim(...a),
}))
vi.mock('../_utils/classify-failure', () => ({
  classifyFailure: (...a: unknown[]) => mockClassify(...a),
  linkIsDown: () => false,
}))
vi.mock('./use-pinned-questions', () => ({
  usePinnedQuestions: () => ({
    pinnedQuestions: new Set<string>(),
    pinnedRef: { current: new Set<string>() },
    togglePin: vi.fn(() => new Set<string>()),
  }),
}))

import { PROGRESS_ERROR_MESSAGES, SIGN_IN } from '../../actions/progress-error-messages'
import type { AnswerFeedback } from '../../types'
import { _resetConnectionState, getConnectionStatus } from '../_utils/connection-state'
import { _resetQuizDeviceId, getQuizDeviceId } from '../_utils/quiz-device-id'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover, isTakenOver } from '../_utils/session-takeover'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { useQuizState } from './use-quiz-state'

const SESSION_ID = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000022'
const NOT_SAVED = 'This answer was not saved. Answer again.'
const GENERAL = 'Failed to check answer. Please try again.'
const ENDED = 'This session has already ended.'
const TAKEN = PROGRESS_ERROR_MESSAGES.session_taken_over
const BAD_ANSWER = PROGRESS_ERROR_MESSAGES.invalid_answer
const EXPLAIN = { explanationText: null, explanationImageUrl: null }

const MC_OK = { success: true, isCorrect: true, correctOptionId: 'opt-a', ...EXPLAIN }
const MC_FEEDBACK = {
  questionType: 'multiple_choice' as const,
  isCorrect: true,
  correctOptionId: 'opt-a',
  ...EXPLAIN,
}

type State = ReturnType<typeof useQuizState>
type Press = (s: State) => Promise<boolean>

const TYPES: { type: string; press: Press; draft: object; checked: object }[] = [
  {
    type: 'multiple choice',
    press: (s) => s.handleSelectAnswer('opt-a'),
    draft: { selectedOptionId: 'opt-a' },
    checked: MC_OK,
  },
  {
    type: 'short answer',
    press: (s) => s.handleTextAnswer('roger'),
    draft: { responseText: 'roger' },
    checked: {
      success: true,
      questionType: 'short_answer',
      isCorrect: true,
      correctAnswer: 'roger',
      ...EXPLAIN,
    },
  },
  {
    type: 'dialog fill',
    press: (s) => s.handleDialogFillAnswer([{ index: 0, text: 'x' }]),
    draft: { blankAnswers: [{ index: 0, text: 'x' }] },
    checked: {
      success: true,
      questionType: 'dialog_fill',
      isCorrect: true,
      blanks: [{ index: 0, isCorrect: true, canonical: 'x' }],
      ...EXPLAIN,
    },
  },
  {
    type: 'ordering',
    press: (s) => s.handleOrderingAnswer(['a', 'b']),
    draft: { order: ['a', 'b'] },
    checked: {
      success: true,
      questionType: 'ordering',
      isCorrect: true,
      correctOrder: ['a', 'b'],
      ...EXPLAIN,
    },
  },
  {
    type: 'diagram label',
    press: (s) => s.handleDiagramLabelAnswer([{ zoneId: 'z', labelId: 'l' }]),
    draft: { mapping: [{ zoneId: 'z', labelId: 'l' }] },
    checked: {
      success: true,
      questionType: 'diagram_label',
      isCorrect: true,
      correctMapping: [{ zoneId: 'z', labelId: 'l' }],
      ...EXPLAIN,
    },
  },
]

function question(id: string) {
  return {
    id,
    question_text: id,
    question_image_url: null,
    question_number: null,
    explanation_text: null,
    explanation_image_url: null,
    options: [],
    question_type: 'multiple_choice' as const,
    dialog_template: null,
    blanks_safe: null,
    ordering_items: null,
    diagram_config: null,
  }
}

const QUESTIONS = [question(Q1), question(Q2)]

function mount(over: Partial<Parameters<typeof useQuizState>[0]> = {}) {
  return renderHook(() =>
    useQuizState({
      userId: 'user-1',
      sessionId: SESSION_ID,
      questions: QUESTIONS,
      mode: 'study',
      ...over,
    }),
  )
}

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** Longer than both quiet resends of a failed send (2 s, then 4 s). */
const RESENDS_OVER_MS = 10_000
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** Lets every settled promise and its state updates run. */
const settle = () => act(async () => new Promise<void>((r) => setTimeout(r, 0)))

async function press(result: { current: State }, how: Press = TYPES[0]!.press) {
  await act(async () => {
    await how(result.current)
  })
  await settle()
}

beforeEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetRunnerExit()
  _resetQuizDeviceId()
  mockCheck.mockResolvedValue(MC_OK)
  mockSave.mockResolvedValue({ success: true })
  mockPosition.mockResolvedValue({ success: true })
  mockClaim.mockResolvedValue({ success: true })
  mockClassify.mockResolvedValue('server')
})

afterEach(() => {
  vi.useRealTimers()
})

describe('an answer goes in once', () => {
  it.each(TYPES)(
    'checks a $type answer once in practice',
    async ({ press: how, draft, checked }) => {
      const gate = deferred<object>()
      mockCheck.mockReturnValue(gate.promise)
      mockCheckNonMc.mockReturnValue(gate.promise)
      const { result } = mount()
      let second: boolean | undefined
      await act(async () => {
        const first = how(result.current)
        const again = how(result.current)
        gate.resolve(checked)
        second = await again
        await first
      })
      expect(second).toBe(false)
      expect(mockCheck.mock.calls.length + mockCheckNonMc.mock.calls.length).toBe(1)
      expect(result.current.existingAnswer).toMatchObject(draft)
      expect(result.current.answeredCount).toBe(1)
    },
  )

  it.each(TYPES)('saves a $type answer once in an exam', async ({ press: how, draft }) => {
    const { result } = mount({ mode: 'exam', examMode: 'mock_exam' })
    await act(async () => {
      await Promise.all([how(result.current), how(result.current)])
    })
    await settle()
    expect(mockSave).toHaveBeenCalledTimes(1)
    expect(result.current.existingAnswer).toMatchObject(draft)
    expect(result.current.answeredCount).toBe(1)
  })
})

describe('practice feedback', () => {
  it.each(TYPES)('of a $type answer is what the server sent', async (c) => {
    const { press: how, draft, checked } = c
    mockCheck.mockResolvedValue(checked)
    mockCheckNonMc.mockResolvedValue(checked)
    const { result } = mount()
    let accepted: boolean | undefined
    await act(async () => {
      accepted = await how(result.current)
    })
    expect(accepted).toBe(true)
    const [call] = [...mockCheck.mock.calls, ...mockCheckNonMc.mock.calls]
    expect(call?.[0]).toMatchObject({ questionId: Q1, ...draft })
    expect({ success: true, ...result.current.currentFeedback }).toEqual({
      questionType: 'multiple_choice',
      ...checked,
    })
  })

  it('does not come from a call that throws, and the answer is removed', async () => {
    vi.useFakeTimers()
    mockCheck.mockRejectedValue(new Error('server fault'))
    const { result } = mount()
    let pending!: Promise<boolean>
    act(() => {
      pending = result.current.handleSelectAnswer('opt-a')
    })
    await pass(RESENDS_OVER_MS)
    const accepted = await pending
    expect(accepted).toBe(false)
    expect(result.current.existingAnswer).toBeUndefined()
    expect(result.current.currentFeedback).toBeNull()
    expect(result.current.refusal).toBe(GENERAL)
  })

  it('appears for the answered question when the student moved on before it arrived', async () => {
    const gate = deferred<object>()
    mockCheck.mockReturnValue(gate.promise)
    const { result } = mount()
    let pending!: Promise<boolean>
    act(() => {
      pending = result.current.handleSelectAnswer('opt-a')
    })
    act(() => result.current.navigateTo(1))
    await act(async () => {
      gate.resolve(MC_OK)
      await pending
    })
    expect(result.current.currentFeedback).toBeNull()
    act(() => result.current.navigateTo(0))
    expect(result.current.currentFeedback).toEqual(MC_FEEDBACK)
  })

  it.each([
    ['the mapped message', ENDED, ENDED, 1],
    ['the general message', 'Could not check answer', GENERAL, 3],
  ])(
    'removes a failed answer, shows %s and allows a new answer',
    async (_l, sent, shown, faults) => {
      vi.useFakeTimers()
      for (let fault = 0; fault < faults; fault++) {
        mockCheck.mockResolvedValueOnce({ success: false, error: sent })
      }
      const { result } = mount()
      let pending!: Promise<boolean>
      act(() => {
        pending = result.current.handleSelectAnswer('opt-a')
      })
      await pass(RESENDS_OVER_MS)
      await act(async () => {
        await pending
      })
      expect(mockCheck).toHaveBeenCalledTimes(faults)
      expect(result.current.existingAnswer).toBeUndefined()
      expect(result.current.refusal).toBe(shown)

      await act(async () => {
        await result.current.handleSelectAnswer('opt-b')
      })
      expect(result.current.existingAnswer?.selectedOptionId).toBe('opt-b')
      expect(result.current.currentFeedback).toEqual(MC_FEEDBACK)
      expect(result.current.refusal).toBeNull()
    },
  )

  it.each([
    { type: TYPES[0]!, faults: 1, sent: 'a thrown call' },
    { type: TYPES[1]!, faults: 2, sent: 'an unmapped error' },
  ])(
    'checks a waiting $type.type answer after $faults server fault(s), shown as $sent, without an error',
    async ({ type, faults, sent }) => {
      vi.useFakeTimers()
      const check = type.type === 'multiple choice' ? mockCheck : mockCheckNonMc
      const fault = () =>
        sent === 'a thrown call'
          ? Promise.reject(new Error('500'))
          : Promise.resolve({ success: false, error: 'Could not check answer' })
      // The first send finds no connection, so the answer waits.
      mockClassify.mockResolvedValueOnce('offline')
      check.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      for (let n = 0; n < faults; n++) check.mockImplementationOnce(fault)
      check.mockResolvedValue(type.checked)
      const shownErrors: (string | null)[] = []
      const { result } = renderHook(() => {
        const state = useQuizState({
          userId: 'user-1',
          sessionId: SESSION_ID,
          questions: QUESTIONS,
          mode: 'study',
        })
        shownErrors.push(state.refusal, state.error)
        return state
      })
      let pending!: Promise<boolean>
      act(() => {
        pending = type.press(result.current)
      })
      await pass(0)

      act(() => {
        window.dispatchEvent(new Event('online'))
      })
      await pass(RESENDS_OVER_MS)

      await expect(pending).resolves.toBe(true)
      expect({ success: true, ...result.current.currentFeedback }).toEqual({
        questionType: 'multiple_choice',
        ...type.checked,
      })
      expect(shownErrors.filter(Boolean)).toEqual([])
      expect(getConnectionStatus()).toBe('ok')
    },
  )

  it.each([
    ['a mapped refusal', BAD_ANSWER],
    ['Invalid input', 'Invalid input'],
  ])('sends a check that the server answers with %s only once', async (_l, error) => {
    vi.useFakeTimers()
    mockCheck.mockResolvedValue({ success: false, error })
    const { result } = mount()
    act(() => {
      void result.current.handleSelectAnswer('opt-a')
    })
    await pass(RESENDS_OVER_MS)
    expect(mockCheck).toHaveBeenCalledTimes(1)
    expect(result.current.existingAnswer).toBeUndefined()
    expect(getConnectionStatus()).toBe('ok')
  })

  it('counts a result of another question type as a failed check', async () => {
    mockCheckNonMc.mockResolvedValue(TYPES[2]!.checked)
    const { result } = mount()
    await press(result, TYPES[1]!.press)
    expect(result.current.existingAnswer).toBeUndefined()
    expect(result.current.currentFeedback).toBeNull()
    expect(result.current.refusal).toBe(GENERAL)
  })

  it('shows that a check runs only at the question that waits for it', async () => {
    const first = deferred<object>()
    const second = deferred<object>()
    mockCheck.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { result } = mount()
    expect(result.current.answering).toBe(false)
    let one!: Promise<boolean>
    let two!: Promise<boolean>
    act(() => {
      one = result.current.handleSelectAnswer('opt-a')
    })
    act(() => result.current.navigateTo(1))
    act(() => {
      two = result.current.handleSelectAnswer('opt-a')
    })
    await act(async () => {
      first.resolve(MC_OK)
      await one
    })
    expect(result.current.answering).toBe(true)
    await act(async () => {
      second.resolve(MC_OK)
      await two
    })
    expect(result.current.answering).toBe(false)
  })
})

describe('exam answers', () => {
  const exam = () => mount({ mode: 'exam', examMode: 'mock_exam' })

  it.each(TYPES)(
    'takes a $type answer without a wait, a check or feedback',
    async ({ press: how }) => {
      mockSave.mockReturnValue(new Promise(() => {}))
      const { result } = exam()
      let accepted: boolean | undefined
      await act(async () => {
        accepted = await how(result.current)
      })
      expect(accepted).toBe(true)
      expect(result.current.answering).toBe(false)
      expect(result.current.feedback.size).toBe(0)
      expect(mockCheck).not.toHaveBeenCalled()
      expect(mockCheckNonMc).not.toHaveBeenCalled()
    },
  )

  it('go out before a move that follows in the same moment', async () => {
    const { result } = exam()
    await act(async () => {
      void result.current.handleSelectAnswer('opt-a')
      result.current.navigateTo(1)
    })
    await settle()
    expect(mockSave).toHaveBeenCalledTimes(1)
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ questionId: Q1 }))
    expect(mockPosition).toHaveBeenCalledTimes(1)
    expect(mockSave.mock.invocationCallOrder[0]).toBeLessThan(
      mockPosition.mock.invocationCallOrder[0]!,
    )
  })

  it('marks only the saved question as saved, also after the student moved on', async () => {
    const gate = deferred<object>()
    mockSave.mockReturnValueOnce(gate.promise)
    const { result } = exam()
    await press(result)
    expect(result.current.answerSaved).toBe(false)
    act(() => result.current.navigateTo(1))
    await act(async () => gate.resolve({ success: true }))
    await settle()
    expect(result.current.answerSaved).toBe(false)
    act(() => result.current.navigateTo(0))
    expect(result.current.answerSaved).toBe(true)
  })

  it('keep the time that the student needed and go out with it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { result } = exam()
    vi.advanceTimersByTime(3_000)
    // The device clock jumps a minute during the visit; it does not count.
    vi.setSystemTime(Date.now() + 60_000)
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    expect(result.current.existingAnswer?.responseTimeMs).toBe(3_000)
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        questionId: Q1,
        answer: { selectedOptionId: 'opt-a' },
        timeSpentMs: 3_000,
      }),
    )
  })

  it('removes the refused answer, not the one on the screen, after the student moved on', async () => {
    const gate = deferred<object>()
    mockSave.mockReturnValueOnce(gate.promise)
    const { result } = exam()
    await press(result)
    act(() => result.current.navigateTo(1))
    await press(result, (s) => s.handleSelectAnswer('opt-b'))
    await act(async () => gate.resolve({ success: false, error: BAD_ANSWER }))
    await settle()
    expect(result.current.existingAnswer?.selectedOptionId).toBe('opt-b')
    act(() => result.current.navigateTo(0))
    expect(result.current.existingAnswer).toBeUndefined()
  })

  it('removes an answer that the server refuses and shows its message', async () => {
    mockSave.mockResolvedValue({ success: false, error: BAD_ANSWER })
    const { result } = exam()
    await press(result)
    expect(result.current.existingAnswer).toBeUndefined()
    expect(result.current.answeredCount).toBe(0)
    expect(result.current.refusal).toBe(BAD_ANSWER)
  })

  it('keeps an answer without the saved mark when the server has a newer one', async () => {
    mockSave.mockResolvedValue({ success: true, stale: true })
    const { result } = exam()
    await press(result)
    expect(result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(result.current.answerSaved).toBe(false)
    expect(result.current.answerSaves.unsaved).toBe(0)
  })
})

describe('signed out or taken over', () => {
  const MODES = [
    ['practice', { mode: 'study' }],
    ['an exam', { mode: 'exam', examMode: 'mock_exam' }],
  ] as const
  const CAUSES = [
    ['signed out', 'signed-out', SIGN_IN],
    ['taken over', 'server', TAKEN],
  ] as const
  const CASES = MODES.flatMap(([mode, opts]) =>
    CAUSES.map(([cause, probe, error]) => ({ mode, opts, cause, probe, error })),
  )

  it.each(CASES)('removes the answer and asks for it again in $mode when $cause', async (c) => {
    mockClassify.mockResolvedValue(c.probe)
    mockCheck.mockResolvedValue({ success: false, error: c.error })
    mockSave.mockResolvedValue({ success: false, error: c.error })
    const { result } = mount(c.opts)
    await press(result)
    expect(mockCheck.mock.calls.length + mockSave.mock.calls.length).toBe(1)
    expect(result.current.existingAnswer).toBeUndefined()
    expect(result.current.refusal).toBe(NOT_SAVED)
    expect(result.current.error).toBeNull()
  })
})

describe('saved answers at the start', () => {
  const SAVED = { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 800 } }
  const restored = () => new Map<string, AnswerFeedback>([[Q1, MC_FEEDBACK]])

  it.each(['study', 'discovery'] as const)('are on the screen with feedback in %s', (mode) => {
    const { result } = mount({ mode, initialAnswers: SAVED, initialFeedback: restored() })
    expect(result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(result.current.currentFeedback).toEqual(MC_FEEDBACK)
  })

  it('are on the screen of an exam with the saved mark and no feedback', () => {
    const { result } = mount({
      mode: 'exam',
      examMode: 'mock_exam',
      initialAnswers: SAVED,
      initialFeedback: restored(),
    })
    expect(result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(result.current.answerSaved).toBe(true)
    expect(result.current.currentFeedback).toBeNull()
    expect(result.current.feedback.size).toBe(0)
  })

  it('accept no new press in Discovery', async () => {
    const { result } = mount({
      mode: 'discovery',
      initialAnswers: SAVED,
      initialFeedback: restored(),
    })
    await press(result, (s) => s.handleSelectAnswer('opt-b'))
    expect(result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(mockCheck).not.toHaveBeenCalled()
    expect(mockSave).not.toHaveBeenCalled()
  })
})

describe('an empty diagram answer', () => {
  it.each([
    ['practice', { mode: 'study' }],
    ['an exam', { mode: 'exam', examMode: 'mock_exam' }],
  ] as const)('sends nothing in %s', async (_l, opts) => {
    const { result } = mount(opts)
    let accepted: boolean | undefined
    await act(async () => {
      accepted = await result.current.handleDiagramLabelAnswer([])
    })
    await settle()
    expect(accepted).toBe(false)
    expect(result.current.answeredCount).toBe(0)
    expect(mockCheckNonMc).not.toHaveBeenCalled()
    expect(mockSave).not.toHaveBeenCalled()
  })
})

describe('a check call', () => {
  it.each([
    [3_000, 3_000],
    [1_000_000_000_000, 86_400_000],
  ])('after a visit of %s ms sends %s ms with the session and device', async (visit, sent) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    mockCheckNonMc.mockResolvedValue(TYPES[1]!.checked)
    const stopwatch = vi.spyOn(performance, 'now').mockReturnValue(1_000)
    const { result } = mount()
    stopwatch.mockReturnValue(1_000 + visit)
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    act(() => result.current.navigateTo(1))
    stopwatch.mockReturnValue(1_000 + 2 * visit)
    await act(async () => {
      await result.current.handleTextAnswer('roger')
    })
    const meta = { sessionId: SESSION_ID, deviceId: getQuizDeviceId(), timeSpentMs: sent }
    expect(mockCheck).toHaveBeenCalledWith(expect.objectContaining(meta))
    expect(mockCheckNonMc).toHaveBeenCalledWith(expect.objectContaining(meta))
  })

  it('waits for the connection and then shows the feedback', async () => {
    mockClassify.mockResolvedValue('offline')
    mockCheck.mockRejectedValueOnce(new TypeError('fetch failed'))
    const { result } = mount()
    let pending!: Promise<boolean>
    act(() => {
      pending = result.current.handleSelectAnswer('opt-a')
    })
    await settle()
    expect(getConnectionStatus()).toBe('offline')
    expect(result.current.answering).toBe(true)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await pending
    })
    expect(result.current.currentFeedback).toEqual(MC_FEEDBACK)
  })

  it('marks the session as taken over when the server refuses it for that reason', async () => {
    mockCheck.mockResolvedValue({ success: false, error: TAKEN })
    const { result } = mount()
    await press(result)
    expect(isTakenOver(SESSION_ID)).toBe(true)
  })
})
