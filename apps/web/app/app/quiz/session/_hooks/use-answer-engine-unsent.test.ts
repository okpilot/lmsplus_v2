// Answers that are not sent yet survive a new page. Driven through the quiz state; a "reload" is an
// unmount, a reset of the module state and a new mount on the same tab storage. Fake here: the
// Server Actions, the failure probe, the router and the pinned questions.
import { act, render, renderHook } from '@testing-library/react'
import { createElement } from 'react'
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
const mockFinish = vi.hoisted(() => vi.fn())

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
vi.mock('../../actions/finish', () => ({
  finishQuizSession: (...a: unknown[]) => mockFinish(...a),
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

import {
  INVALID_INPUT,
  PROGRESS_ERROR_MESSAGES,
  SIGN_IN,
} from '../../actions/progress-error-messages'
import { _resetConnectionState } from '../_utils/connection-state'
import { _resetQuizDeviceId } from '../_utils/quiz-device-id'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover, isTakenOver } from '../_utils/session-takeover'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { useQuizState } from './use-quiz-state'
import { useServerSessionBootstrap } from './use-server-session-bootstrap'

const SESSION_ID = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000022'
const Q3 = '00000000-0000-4000-a000-000000000033'
const Q4 = '00000000-0000-4000-a000-000000000044'
const KEY = `quiz-unsent:user-1:${SESSION_ID}`
const TAKEN = PROGRESS_ERROR_MESSAGES.session_taken_over!
const BAD_ANSWER = PROGRESS_ERROR_MESSAGES.invalid_answer!
const ENDED = PROGRESS_ERROR_MESSAGES.session_ended!
const EXPLAIN = { explanationText: null, explanationImageUrl: null }
const MC_OK = { success: true, isCorrect: true, correctOptionId: 'opt-a', ...EXPLAIN }

type State = ReturnType<typeof useQuizState>
type Press = (s: State) => Promise<boolean>
type QuestionType =
  'multiple_choice' | 'short_answer' | 'dialog_fill' | 'ordering' | 'diagram_label'

const TYPES: { type: QuestionType; press: Press; draft: object; checked: object }[] = [
  {
    type: 'multiple_choice',
    press: (s) => s.handleSelectAnswer('opt-a'),
    draft: { selectedOptionId: 'opt-a' },
    checked: MC_OK,
  },
  {
    type: 'short_answer',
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
    type: 'dialog_fill',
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
    type: 'diagram_label',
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

const EXAM = { mode: 'exam', examMode: 'mock_exam' } as const
const PRACTICE = { mode: 'study' } as const

function question(id: string, type: QuestionType = 'multiple_choice') {
  return {
    id,
    question_text: id,
    question_image_url: null,
    question_number: null,
    explanation_text: null,
    explanation_image_url: null,
    options: [],
    question_type: type,
    dialog_template: null,
    blanks_safe: null,
    ordering_items: null,
    diagram_config: null,
  }
}

const QUESTIONS = [question(Q1), question(Q2)]

type Over = Partial<Parameters<typeof useQuizState>[0]>
const optionsFor = (over: Over) => ({
  userId: 'user-1',
  sessionId: SESSION_ID,
  questions: QUESTIONS,
  ...PRACTICE,
  ...over,
})

function mount(over: Over = {}, strict = false) {
  return renderHook(() => useQuizState(optionsFor(over)), { reactStrictMode: strict })
}

type Mounted = ReturnType<typeof mount>

/** Lets every settled promise, effect and state update run. */
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
/** Longer than the minute that a failed save is sent again (a practice check ends sooner). */
const RESENDS_OVER_MS = 90_000

/** What a new page load starts with: no module state, fresh mocks. The tab storage stays. */
function resetPage() {
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetRunnerExit()
  _resetQuizDeviceId()
  vi.resetAllMocks()
  mockCheck.mockResolvedValue(MC_OK)
  mockSave.mockResolvedValue({ success: true })
  mockPosition.mockResolvedValue({ success: true })
  mockClaim.mockResolvedValue({ success: true })
  mockClassify.mockResolvedValue('server')
}

/** Every answer send from now on hangs: the answers wait. */
function holdSends() {
  const never = () => new Promise<never>(() => {})
  mockCheck.mockImplementation(never)
  mockCheckNonMc.mockImplementation(never)
  mockSave.mockImplementation(never)
}

async function press(m: Mounted, how: Press = TYPES[0]!.press) {
  act(() => {
    void how(m.result.current)
  })
  await pass()
}

/** Leaves the page while the given options of Q1, Q2, ... are still unsent. */
async function leaveWithUnsent(options: string[], over: Over = {}) {
  holdSends()
  const m = mount(over)
  for (const [i, option] of options.entries()) {
    act(() => m.result.current.navigateTo(i))
    await press(m, (s) => s.handleSelectAnswer(option))
  }
  m.unmount()
  resetPage()
}

function stored(key = KEY): Record<string, unknown> {
  return JSON.parse(sessionStorage.getItem(key) ?? '{}')
}

const sentSaves = () => mockSave.mock.calls.map((c) => c[0])

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  resetPage()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('answers that wait when the sign-in expires', () => {
  it('are saved and shown when the student signs in again and opens the exam', async () => {
    const four = [question(Q1), question(Q2), question(Q3), question(Q4)]
    let expire!: () => void
    const expired = new Promise<void>((r) => {
      expire = r
    })
    mockSave.mockImplementation(async () => {
      await expired
      return { success: false, error: SIGN_IN }
    })
    mockClassify.mockResolvedValue('signed-out')
    const before = mount({ ...EXAM, questions: four })
    for (const [i, option] of ['opt-a', 'opt-b', 'opt-c', 'opt-d'].entries()) {
      act(() => before.result.current.navigateTo(i))
      await press(before, (s) => s.handleSelectAnswer(option))
    }
    await act(async () => expire())
    await pass()
    expect(Object.keys(stored()).sort()).toEqual([Q1, Q2, Q3, Q4])
    before.unmount()
    resetPage()

    const after = mount({ ...EXAM, questions: four })
    await pass()

    expect(sentSaves().map((s) => [s.questionId, s.answer])).toEqual([
      [Q1, { selectedOptionId: 'opt-a' }],
      [Q2, { selectedOptionId: 'opt-b' }],
      [Q3, { selectedOptionId: 'opt-c' }],
      [Q4, { selectedOptionId: 'opt-d' }],
    ])
    expect(after.result.current.answeredCount).toBe(4)
    expect(after.result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(after.result.current.answerSaved).toBe(true)
    expect(after.result.current.answerSaves.unsaved).toBe(0)
    expect(stored()).toEqual({})
  })
})

describe('answers that wait when the page reloads', () => {
  it.each(TYPES)('of type $type are checked and shown with feedback in practice', async (c) => {
    const questions = [question(Q1, c.type)]
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    holdSends()
    const before = mount({ questions })
    vi.advanceTimersByTime(3_000)
    vi.setSystemTime(Date.now() + 60_000)
    await press(before, c.press)
    before.unmount()
    resetPage()
    mockCheck.mockResolvedValue(c.checked)
    mockCheckNonMc.mockResolvedValue(c.checked)

    const after = mount({ questions })
    await pass()

    const calls = [...mockCheck.mock.calls, ...mockCheckNonMc.mock.calls]
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[0]).toMatchObject({ questionId: Q1, timeSpentMs: 3_000, ...c.draft })
    expect(after.result.current.existingAnswer).toMatchObject(c.draft)
    expect(after.result.current.currentFeedback).toMatchObject({ isCorrect: true })
    expect(stored()).toEqual({})
  })

  it.each(TYPES)('of type $type are saved and shown in an exam', async (c) => {
    const questions = [question(Q1, c.type)]
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    holdSends()
    const before = mount({ ...EXAM, questions })
    vi.advanceTimersByTime(3_000)
    vi.setSystemTime(Date.now() + 60_000)
    await press(before, c.press)
    before.unmount()
    resetPage()

    const after = mount({ ...EXAM, questions })
    await pass()

    expect(sentSaves()).toEqual([
      expect.objectContaining({ questionId: Q1, answer: c.draft, timeSpentMs: 3_000 }),
    ])
    expect(after.result.current.existingAnswer).toMatchObject(c.draft)
    expect(after.result.current.answerSaved).toBe(true)
    expect(after.result.current.currentFeedback).toBeNull()
    expect(stored()).toEqual({})
  })

  it('are each sent only once when the page is set up twice', async () => {
    await leaveWithUnsent(['opt-a', 'opt-b'], EXAM)

    mount(EXAM, true)
    await pass()

    expect(sentSaves().map((s) => s.questionId)).toEqual([Q1, Q2])
  })
})

describe('a stored answer that must not be sent', () => {
  it('is dropped when the server already has an answer for the question', async () => {
    await leaveWithUnsent(['opt-b', 'opt-c'], EXAM)
    expect(Object.keys(stored()).sort()).toEqual([Q1, Q2])

    const after = mount({
      ...EXAM,
      initialAnswers: { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 1 } },
    })
    await pass()

    expect(sentSaves().map((s) => s.questionId)).toEqual([Q2])
    expect(after.result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(stored()).toEqual({})
  })

  it('is dropped when its question is not in the session', async () => {
    await leaveWithUnsent(['opt-a', 'opt-b'], EXAM)
    expect(Object.keys(stored()).sort()).toEqual([Q1, Q2])

    mount({ ...EXAM, questions: [question(Q1)] })
    await pass()

    expect(sentSaves().map((s) => s.questionId)).toEqual([Q1])
    expect(stored()).toEqual({})
  })
})

describe('the claim of the device after a reload', () => {
  function Runner(props: Readonly<{ over: Over }>) {
    useQuizState(optionsFor(props.over))
    return null
  }
  function Page(props: Readonly<{ over: Over }>) {
    useServerSessionBootstrap({ userId: 'user-1', sessionId: SESSION_ID })
    return createElement(Runner, props)
  }

  it.each([
    ['practice', PRACTICE, mockCheck],
    ['an exam', EXAM, mockSave],
  ])('goes out before the first stored answer in %s', async (_l, opts, send) => {
    await leaveWithUnsent(['opt-a'], opts)

    render(createElement(Page, { over: opts }))
    await pass()

    expect(mockClaim).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(mockClaim.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]!)
  })

  it.each([
    ['practice', PRACTICE],
    ['an exam', EXAM],
  ])('keeps the stored answers in %s when another device holds the session', async (_l, opts) => {
    await leaveWithUnsent(['opt-a', 'opt-b'], opts)
    mockCheck.mockResolvedValue({ success: false, error: TAKEN })
    mockSave.mockResolvedValue({ success: false, error: TAKEN })

    mount(opts)
    await pass()

    expect(isTakenOver(SESSION_ID)).toBe(true)
    expect(Object.keys(stored()).sort()).toEqual([Q1, Q2])
  })
})

describe('another person in the same tab', () => {
  it('does not get the answers', async () => {
    await leaveWithUnsent(['opt-a'], EXAM)
    expect(stored()).toHaveProperty(Q1)

    const other = mount({ ...EXAM, userId: 'user-2' })
    await pass()

    expect(mockSave).not.toHaveBeenCalled()
    expect(other.result.current.existingAnswer).toBeUndefined()
    expect(stored()).toHaveProperty(Q1)
  })
})

describe('a tab storage that cannot be used', () => {
  it.each([
    ['text that is not JSON', 'not json{'],
    ['the wrong shape', JSON.stringify({ [Q1]: { answer: 'opt-a' } })],
  ])('removes a stored value with %s and opens the quiz as usual', async (_l, raw) => {
    sessionStorage.setItem(KEY, raw)

    const m = mount()
    await pass()

    expect(sessionStorage.getItem(KEY)).toBeNull()
    expect(mockCheck).not.toHaveBeenCalled()
    expect(m.result.current.existingAnswer).toBeUndefined()
  })

  it.each([
    ['practice', PRACTICE, mockCheck],
    ['an exam', EXAM, mockSave],
  ])('does not stop an answer in %s when each access throws', async (_l, opts, send) => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse)
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)

    const m = mount(opts)
    await press(m)

    expect(write).toHaveBeenCalledWith(KEY, expect.any(String))
    expect(send).toHaveBeenCalledTimes(1)
    expect(m.result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(m.result.current.refusal).toBeNull()
  })
})

describe('a stored answer that the server refuses after the load', () => {
  it.each([
    ['practice', PRACTICE, mockCheck],
    ['an exam', EXAM, mockSave],
  ])('shows its reason in %s and is not sent at the next load', async (_l, opts, send) => {
    await leaveWithUnsent(['opt-a'], opts)
    send.mockResolvedValue({ success: false, error: BAD_ANSWER })

    const second = mount(opts)
    await pass()

    expect(send).toHaveBeenCalledTimes(1)
    expect(second.result.current.refusal).toBe(BAD_ANSWER)
    expect(second.result.current.existingAnswer).toBeUndefined()
    second.unmount()
    resetPage()

    mount(opts)
    await pass()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('a saved answer that the tab storage could not remove', () => {
  it('is not sent a second time by the automatic submit', async () => {
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    mockFinish.mockResolvedValue({ success: true })
    const m = mount(EXAM)
    await press(m)
    expect(remove).toHaveBeenCalledWith(KEY)
    expect(stored()).toHaveProperty(Q1)

    act(() => {
      void m.result.current.handleSubmit(true)
    })
    await pass()

    expect(mockFinish).toHaveBeenCalledTimes(1)
    expect(mockSave).toHaveBeenCalledTimes(1)
  })
})

describe('the stored value', () => {
  it('holds the answer, its type and its time, with no answer key and no feedback', async () => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    holdSends()
    const m = mount({
      initialFeedback: new Map([
        [
          Q2,
          {
            questionType: 'multiple_choice' as const,
            isCorrect: true,
            correctOptionId: 'opt-a',
            ...EXPLAIN,
          },
        ],
      ]),
    })
    vi.advanceTimersByTime(3_000)
    vi.setSystemTime(Date.now() + 60_000)
    await press(m)

    expect(stored()).toEqual({
      [Q1]: {
        questionType: 'multiple_choice',
        answer: { selectedOptionId: 'opt-a' },
        responseTimeMs: 3_000,
      },
    })
  })
})

const SENDERS = [
  { sender: 'practice', opts: PRACTICE, send: mockCheck, ok: MC_OK },
  { sender: 'exam', opts: EXAM, send: mockSave, ok: { success: true } },
]

describe('the stored answer after the outcome of its send', () => {
  const REMOVED = [
    ...SENDERS.map((s) => ({ ...s, outcome: 'accepted', reply: s.ok })),
    { ...SENDERS[1]!, outcome: 'ignored as older', reply: { success: true, stale: true } },
    ...SENDERS.flatMap((s) =>
      [
        ['refused as a bad answer', BAD_ANSWER],
        ['refused as ended', ENDED],
        ['refused as invalid input', INVALID_INPUT],
      ].map(([outcome, error]) => ({ ...s, outcome, reply: { success: false, error } })),
    ),
  ]

  it.each(REMOVED)('is removed when the $sender send is $outcome', async (c) => {
    let whileSending: Record<string, unknown> = {}
    c.send.mockImplementation(async () => {
      whileSending = stored()
      return c.reply
    })
    const m = mount(c.opts)

    await press(m)

    expect(whileSending).toHaveProperty(Q1)
    expect(stored()).toEqual({})
  })

  const KEPT = SENDERS.flatMap((s) =>
    [
      {
        outcome: 'refused for an expired sign-in',
        probe: 'signed-out',
        reply: () => Promise.resolve({ success: false, error: SIGN_IN }),
      },
      {
        outcome: 'refused because another device holds the session',
        probe: 'server',
        reply: () => Promise.resolve({ success: false, error: TAKEN }),
      },
      {
        outcome: 'answered with a server fault until its time is used up',
        probe: 'server',
        reply: () => Promise.resolve({ success: false, error: 'Could not save progress' }),
      },
      {
        outcome: 'a call that throws',
        probe: 'server',
        reply: () => Promise.reject(new Error('500')),
      },
    ].map((o) => ({ ...s, ...o })),
  )

  it.each(KEPT)('is kept when the $sender send is $outcome', async (c) => {
    mockClassify.mockResolvedValue(c.probe)
    c.send.mockImplementation(c.reply)
    const m = mount(c.opts)

    await press(m)
    await pass(RESENDS_OVER_MS)

    // The send is over: the answer is off the screen.
    expect(m.result.current.existingAnswer).toBeUndefined()
    expect(stored()).toHaveProperty(Q1)
  })

  it.each(SENDERS)(
    'is sent again after a reload when a server fault ate the $sender send',
    async (c) => {
      c.send.mockResolvedValue({ success: false, error: 'Could not save progress' })
      const before = mount(c.opts)
      await press(before)
      await pass(RESENDS_OVER_MS)
      before.unmount()
      resetPage()

      mount(c.opts)
      await pass()

      expect(c.send).toHaveBeenCalledTimes(1)
      expect(c.send.mock.calls[0]?.[0]).toMatchObject({ questionId: Q1 })
    },
  )

  it('is replaced by a new answer after a server fault used up its time', async () => {
    mockSave.mockResolvedValue({ success: false, error: 'Could not save progress' })
    const m = mount(EXAM)
    await press(m)
    await pass(RESENDS_OVER_MS)
    holdSends()

    await press(m, (s) => s.handleSelectAnswer('opt-b'))

    expect(stored()).toMatchObject({ [Q1]: { answer: { selectedOptionId: 'opt-b' } } })
  })
})

/** Gives the options of Q1 in turn. No send has a known outcome: a server fault ate each one. */
async function giveWithNoOutcome(options: string[], opts: Over) {
  mockSave.mockResolvedValue({ success: false, error: 'Could not save progress' })
  mockCheck.mockResolvedValue({ success: false, error: 'Could not save progress' })
  const m = mount(opts)
  for (const option of options) {
    await press(m, (s) => s.handleSelectAnswer(option))
    await pass(RESENDS_OVER_MS)
  }
  m.unmount()
  resetPage()
}

const serverHas = (selectedOptionId: string) => ({
  [Q1]: { selectedOptionId, responseTimeMs: 1 },
})

describe('a new answer that the tab storage refuses', () => {
  it('does not leave the older answer to be sent after a reload', async () => {
    mockSave.mockResolvedValue({ success: false, error: 'Could not save progress' })
    const before = mount(EXAM)
    await press(before)
    await pass(RESENDS_OVER_MS)
    expect(stored()).toHaveProperty(Q1)
    const realWrite = Storage.prototype.setItem
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (value.includes('opt-b')) throw new DOMException('full', 'QuotaExceededError')
      realWrite.call(this, key, value)
    })
    holdSends()
    await press(before, (s) => s.handleSelectAnswer('opt-b'))
    expect(write).toHaveBeenCalledWith(KEY, expect.stringContaining('opt-b'))
    write.mockRestore()
    before.unmount()
    resetPage()

    mount(EXAM)
    await pass()

    expect(mockSave).not.toHaveBeenCalled()
  })
})

describe('an answer that replaced one with no known outcome', () => {
  it.each([
    ['the answer before it', ['opt-a', 'opt-b']],
    ['the first of two answers before it', ['opt-a', 'opt-b', 'opt-c']],
  ])('is sent and shown in an exam when the server has %s', async (_l, given) => {
    await giveWithNoOutcome(given, EXAM)

    const after = mount({ ...EXAM, initialAnswers: serverHas('opt-a') })
    await pass()

    const newest = { selectedOptionId: given.at(-1) }
    expect(sentSaves()).toEqual([expect.objectContaining({ questionId: Q1, answer: newest })])
    expect(after.result.current.existingAnswer).toMatchObject(newest)
    expect(stored()).toEqual({})
  })

  it('is sent when the server gives the earlier answer with its keys in another order', async () => {
    const questions = [question(Q1, 'diagram_label')]
    const place = (labelId: string) => (s: State) =>
      s.handleDiagramLabelAnswer([{ zoneId: 'z', labelId }])
    mockSave.mockResolvedValue({ success: false, error: 'Could not save progress' })
    const before = mount({ ...EXAM, questions })
    for (const labelId of ['l1', 'l2']) {
      await press(before, place(labelId))
      await pass(RESENDS_OVER_MS)
    }
    before.unmount()
    resetPage()

    mount({
      ...EXAM,
      questions,
      initialAnswers: { [Q1]: { mapping: [{ labelId: 'l1', zoneId: 'z' }], responseTimeMs: 1 } },
    })
    await pass()

    expect(sentSaves()).toEqual([
      expect.objectContaining({ answer: { mapping: [{ zoneId: 'z', labelId: 'l2' }] } }),
    ])
  })

  it('is dropped in an exam when the server has an answer that this tab never sent', async () => {
    await giveWithNoOutcome(['opt-a', 'opt-b'], EXAM)
    expect(stored()).toHaveProperty(Q1)

    const after = mount({ ...EXAM, initialAnswers: serverHas('opt-z') })
    await pass()

    expect(mockSave).not.toHaveBeenCalled()
    expect(after.result.current.existingAnswer?.selectedOptionId).toBe('opt-z')
    expect(stored()).toEqual({})
  })

  it('is dropped in practice when the server has an answer', async () => {
    await giveWithNoOutcome(['opt-a', 'opt-b'], PRACTICE)
    expect(stored()).toHaveProperty(Q1)

    const after = mount({ ...PRACTICE, initialAnswers: serverHas('opt-a') })
    await pass()

    expect(mockCheck).not.toHaveBeenCalled()
    expect(after.result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(stored()).toEqual({})
  })
})

const FAULTED = { success: false, error: 'Could not save progress' }

/** Gives an answer to Q1 whose send has no known outcome. */
async function giveFaulted(m: Mounted, option: string) {
  mockSave.mockResolvedValue(FAULTED)
  await press(m, (s) => s.handleSelectAnswer(option))
  await pass(RESENDS_OVER_MS)
}

/** Reloads the exam while the server has opt-a for Q1, and expects the given newer answer to win. */
async function expectSentAndShownAfterReload(selectedOptionId: string) {
  const after = mount({ ...EXAM, initialAnswers: serverHas('opt-a') })
  await pass()

  expect(sentSaves()).toEqual([
    expect.objectContaining({ questionId: Q1, answer: { selectedOptionId } }),
  ])
  expect(after.result.current.existingAnswer?.selectedOptionId).toBe(selectedOptionId)
}

describe('the answers that an exam answer replaced', () => {
  it('are still known after a later answer was refused for good', async () => {
    const before = mount(EXAM)
    await giveFaulted(before, 'opt-a')
    mockSave.mockResolvedValue({ success: false, error: BAD_ANSWER })
    await press(before, (s) => s.handleSelectAnswer('opt-b'))
    expect(before.result.current.refusal).toBe(BAD_ANSWER)
    await giveFaulted(before, 'opt-c')
    expect(stored()).toHaveProperty(Q1)
    before.unmount()
    resetPage()

    await expectSentAndShownAfterReload('opt-c')
  })

  it('are still known after the tab storage refused a later answer', async () => {
    const before = mount(EXAM)
    await giveFaulted(before, 'opt-a')
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await giveFaulted(before, 'opt-b')
    expect(write).toHaveBeenCalledWith(KEY, expect.stringContaining('opt-b'))
    write.mockRestore()
    await giveFaulted(before, 'opt-c')
    expect(stored()).toHaveProperty(Q1)
    before.unmount()
    resetPage()

    await expectSentAndShownAfterReload('opt-c')
  })

  it('are still known after a stored answer was refused for good on a reload', async () => {
    await giveWithNoOutcome(['opt-a', 'opt-b'], EXAM)
    mockSave.mockResolvedValue({ success: false, error: BAD_ANSWER })
    const second = mount({ ...EXAM, initialAnswers: serverHas('opt-a') })
    await pass()
    expect(sentSaves()).toEqual([
      expect.objectContaining({ answer: { selectedOptionId: 'opt-b' } }),
    ])
    expect(stored()).toEqual({})
    await giveFaulted(second, 'opt-c')
    expect(stored()).toHaveProperty(Q1)
    second.unmount()
    resetPage()

    await expectSentAndShownAfterReload('opt-c')
  })

  it('are still known after a stored answer was refused by a server fault on a reload', async () => {
    await giveWithNoOutcome(['opt-a'], EXAM)
    mockSave.mockResolvedValue(FAULTED)
    const second = mount(EXAM)
    await pass(RESENDS_OVER_MS)
    expect(stored()).toHaveProperty(Q1)
    await giveFaulted(second, 'opt-b')
    await giveFaulted(second, 'opt-c')
    second.unmount()
    resetPage()

    await expectSentAndShownAfterReload('opt-c')
  })

  it('are not used by the page of another session', async () => {
    const first = mount(EXAM)
    await giveFaulted(first, 'opt-a')
    first.unmount()
    // The same tab goes to another session with the same question; the module state stays.
    const other = '00000000-0000-4000-a000-000000000002'
    const second = mount({ ...EXAM, sessionId: other })
    await giveFaulted(second, 'opt-b')
    expect(stored(`quiz-unsent:user-1:${other}`)).toHaveProperty(Q1)
    second.unmount()
    resetPage()

    // The server of the other session has opt-a from a device, not from this page.
    const after = mount({ ...EXAM, sessionId: other, initialAnswers: serverHas('opt-a') })
    await pass()

    expect(mockSave).not.toHaveBeenCalled()
    expect(after.result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
  })
})

describe('a stored answer with no earlier answers', () => {
  it('is still read and sent after a load', async () => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({
        [Q1]: {
          questionType: 'multiple_choice',
          answer: { selectedOptionId: 'opt-b' },
          responseTimeMs: 3_000,
        },
      }),
    )

    const after = mount(EXAM)
    await pass()

    expect(sentSaves()).toEqual([
      expect.objectContaining({
        questionId: Q1,
        answer: { selectedOptionId: 'opt-b' },
        timeSpentMs: 3_000,
      }),
    ])
    expect(after.result.current.existingAnswer?.selectedOptionId).toBe('opt-b')
  })
})

describe('Discovery', () => {
  it('stores nothing, where practice does', async () => {
    holdSends()
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const unsentWrites = () => write.mock.calls.filter(([k]) => k.startsWith('quiz-unsent:'))
    const discovery = mount({ mode: 'discovery' })
    await press(discovery)
    expect(unsentWrites()).toEqual([])
    discovery.unmount()

    await press(mount(PRACTICE))

    expect(unsentWrites().length).toBeGreaterThan(0)
  })
})
