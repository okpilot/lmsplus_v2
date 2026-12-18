import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuizStateOpts } from '../../session-types'
import type { DraftAnswer } from '../../types'
import type { AnswerState } from '../_utils/answer-state'

// ---- Mocks ----------------------------------------------------------------

// answersRef.current must alias answers — that's the production invariant
// (use-exam-answer-buffer keeps the ref pointing at the live Map). Keeping the
// mocks aligned prevents buffer-sync regressions from being silently masked.
const {
  mockRecordAnswer,
  mockMarkSaving,
  mockClearSaving,
  mockStartChange,
  mockKeepSaved,
  mockCloseChange,
  mockIsChanging,
  mockDispatch,
  mockGetModel,
  mockUnknownIds,
  mockHasUncertain,
  mockAnswerStates,
  mockSavedIds,
  mockResolving,
  mockAnswers,
  mockAnswersRef,
} = vi.hoisted(() => {
  const mockAnswers = new Map<string, DraftAnswer>()
  const mockAnswersRef = { current: mockAnswers }
  return {
    mockRecordAnswer: vi.fn(),
    mockMarkSaving: vi.fn(),
    mockClearSaving: vi.fn(),
    mockStartChange: vi.fn(),
    mockKeepSaved: vi.fn(),
    mockCloseChange: vi.fn(),
    mockIsChanging: vi.fn(),
    mockDispatch: vi.fn(),
    mockGetModel: vi.fn(),
    mockUnknownIds: vi.fn(),
    mockHasUncertain: vi.fn(),
    mockAnswerStates: new Map<string, AnswerState>(),
    mockSavedIds: new Set<string>(),
    mockResolving: new Map<string, unknown>(),
    mockAnswers,
    mockAnswersRef,
  }
})

vi.mock('./use-exam-answer-buffer', () => ({
  useExamAnswerBuffer: () => ({
    answers: mockAnswers,
    answersRef: mockAnswersRef,
    recordAnswer: mockRecordAnswer,
    isChanging: mockIsChanging,
    markSaving: mockMarkSaving,
    clearSaving: mockClearSaving,
    dispatch: mockDispatch,
    getModel: mockGetModel,
    unknownIds: mockUnknownIds,
    hasUncertain: mockHasUncertain,
    answerStates: mockAnswerStates,
    savedIds: mockSavedIds,
    resolving: mockResolving,
    savingIds: new Set<string>(),
    changingId: null,
    startChange: mockStartChange,
    keepSaved: mockKeepSaved,
    closeChange: mockCloseChange,
  }),
}))

const {
  mockSubmitted,
  mockGate,
  mockHandleSubmit,
  mockHandleSave,
  mockHandleDiscard,
  mockSetShowFinishDialog,
  mockUseQuizSubmit,
  mockReadBackAnswer,
} = vi.hoisted(() => {
  const mockSubmitted = { current: false }
  const mockGate = {
    submitted: mockSubmitted,
    inFlight: { current: false },
    busy: { current: false },
    timeUp: { current: false },
    blocked: () => false,
  }
  const mockHandleSubmit = vi.fn()
  const mockHandleSave = vi.fn()
  const mockHandleDiscard = vi.fn()
  const mockSetShowFinishDialog = vi.fn()
  const mockUseQuizSubmit = vi.fn()
  const mockReadBackAnswer = vi.fn()
  return {
    mockSubmitted,
    mockGate,
    mockHandleSubmit,
    mockHandleSave,
    mockHandleDiscard,
    mockSetShowFinishDialog,
    mockUseQuizSubmit,
    mockReadBackAnswer,
  }
})

vi.mock('./use-quiz-submit', () => ({
  useQuizSubmit: (...args: unknown[]) => mockUseQuizSubmit(...args),
  useSubmitGate: () => mockGate,
}))
vi.mock('../_utils/read-back-answer', () => ({
  readBackAnswer: (...a: unknown[]) => mockReadBackAnswer(...a),
}))

const { mockRouterReplace } = vi.hoisted(() => ({
  mockRouterReplace: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockRouterReplace }),
}))

// ---- Subject under test (after mocks) ------------------------------------

import { useExamPipeline } from './use-exam-state'

// ---- Fixtures ------------------------------------------------------------

const USER_ID = 'user-aaa'
const SESSION_ID = 'sess-bbb'
const Q1 = '00000000-0000-4000-a000-000000000001'

function makeQuizOpts(overrides: Partial<QuizStateOpts> = {}): QuizStateOpts {
  return {
    userId: USER_ID,
    sessionId: SESSION_ID,
    questions: [{ id: Q1, question_type: 'multiple_choice' } as QuizStateOpts['questions'][0]],
    subjectName: 'Meteorology',
    subjectCode: 'MET',
    ...overrides,
  }
}

function makeOpts(quizOptsOverrides: Partial<QuizStateOpts> = {}) {
  return {
    quizOpts: makeQuizOpts(quizOptsOverrides),
    getQuestionId: vi.fn(() => Q1),
    getAnswerStartTime: vi.fn(() => Date.now()),
    currentIndexRef: { current: 0 },
    navigateTo: vi.fn(),
    navigate: vi.fn(),
    resendAccepted: vi.fn(),
  }
}

function makeSubmitResult(overrides: Record<string, unknown> = {}) {
  return {
    submitted: mockSubmitted,
    error: null,
    submitting: false,
    handleSubmit: mockHandleSubmit,
    handleSave: mockHandleSave,
    handleDiscard: mockHandleDiscard,
    showFinishDialog: false,
    setShowFinishDialog: mockSetShowFinishDialog,
    clearError: vi.fn(),
    ...overrides,
  }
}

// ---- Lifecycle -----------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
  mockAnswers.clear()
  mockSavedIds.clear()
  mockAnswersRef.current = mockAnswers
  mockResolving.clear()
  mockDispatch.mockReturnValue([])
  mockUnknownIds.mockReturnValue(new Set())
  mockHasUncertain.mockReturnValue(false)
  mockReadBackAnswer.mockResolvedValue({ kind: 'unreachable' })
  mockUseQuizSubmit.mockReturnValue(makeSubmitResult())
})

// ---- Return shape --------------------------------------------------------

describe('useExamPipeline — return shape', () => {
  it('exposes all expected keys', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const keys = Object.keys(result.current)
    expect(keys).toContain('answers')
    expect(keys).toContain('feedback')
    expect(keys).toContain('handleSelectAnswer')
    expect(keys).toContain('navigateTo')
    expect(keys).toContain('navigate')
    expect(keys).toContain('submitted')
    expect(keys).toContain('error')
    expect(keys).toContain('submitting')
    expect(keys).toContain('handleSubmit')
    expect(keys).toContain('handleSave')
    expect(keys).toContain('handleDiscard')
    expect(keys).toContain('showFinishDialog')
    expect(keys).toContain('setShowFinishDialog')
    expect(keys).toContain('openFinishDialog')
    expect(keys).toContain('resolving')
    expect(keys).toContain('handleDiagramLabelAnswer')
  })
})

// ---- feedback is always an empty Map ------------------------------------

describe('useExamPipeline — feedback', () => {
  it('feedback is an empty Map', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.feedback).toBeInstanceOf(Map)
    expect(result.current.feedback.size).toBe(0)
  })

  it('feedback is stable across renders — same Map instance', () => {
    const { result, rerender } = renderHook(() => useExamPipeline(makeOpts()))
    const first = result.current.feedback
    rerender()
    expect(result.current.feedback).toBe(first)
  })
})

// ---- handleSelectAnswer --------------------------------------------------

describe('useExamPipeline — handleSelectAnswer', () => {
  it('returns a Promise', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const ret = result.current.handleSelectAnswer('opt-x')
    expect(ret).toBeInstanceOf(Promise)
  })

  it('records the provided option id as the selected option', async () => {
    mockRecordAnswer.mockReturnValue(true)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    await result.current.handleSelectAnswer('opt-y')
    expect(mockRecordAnswer).toHaveBeenCalledWith({ selectedOptionId: 'opt-y' })
  })

  it('resolves to false when the buffer reports the answer already locked', async () => {
    mockRecordAnswer.mockReturnValue(false)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const resolved = await result.current.handleSelectAnswer('opt-z')
    expect(resolved).toBe(false)
  })
})

// ---- isExam: true forwarded to useQuizSubmit ----------------------------

describe('useExamPipeline — isExam flag', () => {
  it('enables exam mode', () => {
    renderHook(() => useExamPipeline(makeOpts()))
    const callArg = mockUseQuizSubmit.mock.calls[0]?.[0] as Record<string, unknown>
    expect(callArg.isExam).toBe(true)
  })
})

// ---- quizOpts fields forwarded to useQuizSubmit -------------------------

describe('useExamPipeline — submission metadata forwarding', () => {
  it.each([
    ['userId', 'u-forwarded'],
    ['sessionId', 'sess-forwarded'],
  ] as const)('passes %s to the submit hook', (field, value) => {
    renderHook(() => useExamPipeline(makeOpts({ [field]: value } as Partial<QuizStateOpts>)))
    expect(mockUseQuizSubmit).toHaveBeenCalledWith(expect.objectContaining({ [field]: value }))
  })
})

// ---- navigation forwarding -----------------------------------------------

describe('useExamPipeline — navigation forwarding', () => {
  const threeQuestions = Array.from({ length: 3 }, (_, i) => ({
    id: `q-${i}`,
  })) as unknown as QuizStateOpts['questions']
  const optsAt = (index: number) => ({
    ...makeOpts({ questions: threeQuestions }),
    currentIndexRef: { current: index },
    navigateTo: vi.fn(),
    navigate: vi.fn(),
  })

  it('forwards navigateTo to another question and closes an open change', () => {
    const opts = optsAt(0)
    const { result } = renderHook(() => useExamPipeline(opts))
    result.current.navigateTo(2)
    expect(opts.navigateTo).toHaveBeenCalledWith(2)
    expect(mockCloseChange).toHaveBeenCalledOnce()
  })

  it('forwards navigate to another question and closes an open change', () => {
    const opts = optsAt(1)
    const { result } = renderHook(() => useExamPipeline(opts))
    result.current.navigate(-1)
    expect(opts.navigate).toHaveBeenCalledWith(-1)
    expect(mockCloseChange).toHaveBeenCalledOnce()
  })

  it.each([
    [
      'navigate(+1) on the last question',
      2,
      (r: ReturnType<typeof useExamPipeline>) => r.navigate(1),
    ],
    [
      'navigate(-1) on the first question',
      0,
      (r: ReturnType<typeof useExamPipeline>) => r.navigate(-1),
    ],
    [
      'navigateTo the current question',
      1,
      (r: ReturnType<typeof useExamPipeline>) => r.navigateTo(1),
    ],
    [
      'navigateTo past the last question',
      1,
      (r: ReturnType<typeof useExamPipeline>) => r.navigateTo(3),
    ],
    [
      'navigateTo before the first question',
      1,
      (r: ReturnType<typeof useExamPipeline>) => r.navigateTo(-1),
    ],
  ])('keeps an open change open on %s, and still forwards the call', (_name, index, act) => {
    const opts = optsAt(index)
    const { result } = renderHook(() => useExamPipeline(opts))
    act(result.current)
    expect(mockCloseChange).not.toHaveBeenCalled()
    expect(opts.navigate.mock.calls.length + opts.navigateTo.mock.calls.length).toBe(1)
  })
})

// ---- useQuizSubmit return values surfaced --------------------------------

describe('useExamPipeline — submit state surfacing', () => {
  it('returns true while submission is pending', () => {
    mockUseQuizSubmit.mockReturnValue(makeSubmitResult({ submitting: true }))
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.submitting).toBe(true)
  })

  it('surfaces the submission error string', () => {
    mockUseQuizSubmit.mockReturnValue(makeSubmitResult({ error: 'Submission failed' }))
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.error).toBe('Submission failed')
  })

  it('returns true while the finish dialog is open', () => {
    mockUseQuizSubmit.mockReturnValue(makeSubmitResult({ showFinishDialog: true }))
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.showFinishDialog).toBe(true)
  })

  it('exposes the submit handler that triggers exam submission, passing its options and result through', async () => {
    mockHandleSubmit.mockResolvedValue(undefined)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const outcome = await result.current.handleSubmit({ timeExpired: true })
    expect(mockHandleSubmit).toHaveBeenCalledWith({ timeExpired: true })
    expect(outcome).toBeUndefined()
  })

  it('gives the submit hook the pipeline gate and the model readers', () => {
    renderHook(() => useExamPipeline(makeOpts()))
    expect(mockUseQuizSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        gate: mockGate,
        unknownIds: mockUnknownIds,
        hasUncertain: mockHasUncertain,
      }),
    )
  })

  it('exposes the save-and-exit handler', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.handleSave).toBe(mockHandleSave)
  })

  it('exposes the discard handler that abandons the session', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.handleDiscard).toBe(mockHandleDiscard)
  })

  it('exposes the setter that controls finish-dialog visibility', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.setShowFinishDialog).toBe(mockSetShowFinishDialog)
  })

  it('exposes the submitted ref that tracks whether the exam was submitted', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.submitted).toBe(mockSubmitted)
  })
})

// ---- answers forwarding --------------------------------------------------

describe('useExamPipeline — answers forwarding', () => {
  it('surfaces the answers map from useExamAnswerBuffer', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.answers).toBe(mockAnswers)
  })
})

// ---- non-MC handlers -------------------------------------------------------

describe('useExamPipeline — non-MC handlers', () => {
  it.each([
    ['handleTextAnswer', 'cleared to land', { responseText: 'cleared to land' }],
    [
      'handleDialogFillAnswer',
      [{ index: 0, text: 'cleared' }],
      { blankAnswers: [{ index: 0, text: 'cleared' }] },
    ],
    ['handleOrderingAnswer', ['item-a', 'item-b'], { order: ['item-a', 'item-b'] }],
    [
      'handleDiagramLabelAnswer',
      [{ zoneId: 'z1', labelId: 'l1' }],
      { mapping: [{ zoneId: 'z1', labelId: 'l1' }] },
    ],
  ] as const)('%s records the answer', async (key, arg, draft) => {
    mockRecordAnswer.mockReturnValue(true)
    const opts = makeOpts()
    const { result } = renderHook(() => useExamPipeline(opts))
    const handler = result.current[key] as (a: unknown) => Promise<boolean>
    const resolved = await handler(arg)
    expect(resolved).toBe(true)
    expect(mockRecordAnswer).toHaveBeenCalledWith(draft)
  })

  it('resolves false when a non-MC answer is already locked', async () => {
    mockRecordAnswer.mockReturnValue(false)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const resolved = await result.current.handleTextAnswer('again')
    expect(resolved).toBe(false)
  })
})

describe('useExamPipeline — rejected re-sent answers', () => {
  it('lets the submit hook report a rejected re-send to the question model', () => {
    renderHook(() => useExamPipeline(makeOpts()))
    const refusal = { reason: 'This session has already ended.', sameResult: false }
    const callArg = mockUseQuizSubmit.mock.calls[0]?.[0] as {
      onEnd: (q: string, r: unknown) => void
    }
    callArg.onEnd(Q1, { outcome: 'rejected', seq: 4, refusal })
    expect(mockDispatch).toHaveBeenCalledWith(Q1, { type: 'rejected', seq: 4, refusal })
  })

  it('reports each re-send and each throw of one to the model, by seq', () => {
    renderHook(() => useExamPipeline(makeOpts()))
    const callArg = mockUseQuizSubmit.mock.calls[0]?.[0] as {
      onSent: (q: string, d: unknown, seq: number) => void
      onThrown: (q: string, seq: number) => void
    }
    callArg.onSent(Q1, { selectedOptionId: 'opt-b' }, 7)
    callArg.onThrown(Q1, 7)
    expect(mockDispatch).toHaveBeenCalledWith(Q1, {
      type: 'sent',
      draft: { selectedOptionId: 'opt-b' },
      seq: 7,
      pin: false,
    })
    expect(mockDispatch).toHaveBeenCalledWith(Q1, { type: 'thrown', seq: 7 })
  })
})

describe('useExamPipeline — answer states', () => {
  it('exposes the buffer answer states', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.answerStates).toBe(mockAnswerStates)
  })

  it('keeps the refusal a send reports, under the question it was sent for', async () => {
    mockRecordAnswer.mockReturnValue(true)
    const refusal = { reason: 'This session has already ended.', sameResult: false }
    const onAnswerRecorded = vi.fn(async () => ({
      outcome: 'rejected' as const,
      seq: 3,
      refusal,
    }))
    const { result } = renderHook(() => useExamPipeline({ ...makeOpts(), onAnswerRecorded }))
    await result.current.handleSelectAnswer('opt-a')
    await new Promise((r) => setTimeout(r, 0))
    expect(mockDispatch).toHaveBeenCalledWith(Q1, { type: 'rejected', seq: 3, refusal })
  })

  it('A4: reports a send, and a throw of it, to the model so a later refusal can leave it unknown', async () => {
    mockRecordAnswer.mockReturnValue(true)
    const onAnswerRecorded = vi.fn(
      async (
        _draft: unknown,
        hooks?: { onSent?: (s: number) => void; onThrown?: (s: number) => void },
      ) => {
        hooks?.onSent?.(2)
        hooks?.onThrown?.(2)
        return { outcome: 'failed' as const, seq: 2 }
      },
    )
    const { result } = renderHook(() => useExamPipeline({ ...makeOpts(), onAnswerRecorded }))
    await result.current.handleSelectAnswer('opt-b')
    await new Promise((r) => setTimeout(r, 0))
    expect(mockDispatch).toHaveBeenCalledWith(Q1, {
      type: 'sent',
      draft: { selectedOptionId: 'opt-b' },
      seq: 2,
      pin: false,
    })
    expect(mockDispatch).toHaveBeenCalledWith(Q1, { type: 'thrown', seq: 2 })
    expect(mockDispatch).toHaveBeenCalledWith(Q1, { type: 'failed', seq: 2 })
  })
})

describe('useExamPipeline — reading the stored answer', () => {
  const unknownModel = { state: { kind: 'unknown' }, epoch: 3 }

  beforeEach(() => {
    mockUnknownIds.mockReturnValue(new Set([Q1]))
    mockGetModel.mockReturnValue(unknownModel)
    mockIsChanging.mockReturnValue(false)
  })

  it('openFinishDialog reads each unknown question once and opens the dialog', async () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    await act(async () => result.current.openFinishDialog())
    expect(mockReadBackAnswer).toHaveBeenCalledTimes(1)
    expect(mockReadBackAnswer).toHaveBeenCalledWith(SESSION_ID, Q1)
    expect(mockSetShowFinishDialog).toHaveBeenCalledWith(true)
  })

  it('the timer opener, the raw setter, reads nothing', () => {
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    result.current.setShowFinishDialog(true)
    expect(mockReadBackAnswer).not.toHaveBeenCalled()
  })

  it('a Submit that stopped with "listed" reads each unknown question once', async () => {
    mockHandleSubmit.mockResolvedValue('listed')
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    let outcome: unknown
    await act(async () => {
      outcome = await result.current.handleSubmit()
    })
    expect(outcome).toBe('listed')
    expect(mockReadBackAnswer).toHaveBeenCalledTimes(1)
  })

  it('a Submit that went through reads nothing', async () => {
    mockHandleSubmit.mockResolvedValue(undefined)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    await act(async () => void (await result.current.handleSubmit()))
    expect(mockReadBackAnswer).not.toHaveBeenCalled()
  })

  it('reads nothing for a question with a change open', async () => {
    mockIsChanging.mockReturnValue(true)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    await act(async () => result.current.openFinishDialog())
    expect(mockReadBackAnswer).not.toHaveBeenCalled()
  })
})

describe('useExamPipeline — saved answers', () => {
  it('exposes the ids of the answers the server has saved', () => {
    mockSavedIds.add(Q1)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    expect(result.current.savedIds).toBe(mockSavedIds)
  })

  it('marks the question saved once the background save ends saved', async () => {
    mockRecordAnswer.mockReturnValue(true)
    const onAnswerRecorded = vi.fn(async () => ({ outcome: 'saved' as const, seq: 1 }))
    const { result } = renderHook(() => useExamPipeline({ ...makeOpts(), onAnswerRecorded }))
    await result.current.handleSelectAnswer('opt-a')
    await new Promise((r) => setTimeout(r, 0))
    expect(mockDispatch).toHaveBeenCalledWith(Q1, { type: 'saved', seq: 1 })
  })

  it('does not mark the question saved when the background save is rejected', async () => {
    mockRecordAnswer.mockReturnValue(true)
    const onAnswerRecorded = vi.fn(async () => ({
      outcome: 'rejected' as const,
      seq: 1,
      refusal: { sameResult: false },
    }))
    const { result } = renderHook(() => useExamPipeline({ ...makeOpts(), onAnswerRecorded }))
    await result.current.handleSelectAnswer('opt-a')
    await new Promise((r) => setTimeout(r, 0))
    expect(onAnswerRecorded).toHaveBeenCalledOnce()
    expect(mockDispatch).not.toHaveBeenCalledWith(Q1, { type: 'saved', seq: 1 })
  })
})

// ---- closing a change by confirming the saved option -----------------------

describe('useExamPipeline — a recorded answer ends its pick', () => {
  it('A3: moves changeCount on every recorded answer, so a later rollback never shows an unconfirmed pick', async () => {
    mockIsChanging.mockReturnValue(true)
    mockRecordAnswer.mockReturnValue(true)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const before = result.current.changeCount
    await act(async () => {
      await result.current.handleSelectAnswer('opt-b')
    })
    expect(result.current.changeCount).toBe(before + 1)
  })

  it('A3: also moves it when a first answer is recorded', async () => {
    mockIsChanging.mockReturnValue(false)
    mockRecordAnswer.mockReturnValue(true)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const before = result.current.changeCount
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    expect(result.current.changeCount).toBe(before + 1)
  })
})

describe('useExamPipeline — change closed without a new answer', () => {
  it('moves changeCount when a change is open and the record returns false', async () => {
    mockIsChanging.mockReturnValue(true)
    mockRecordAnswer.mockReturnValue(false)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const before = result.current.changeCount
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    expect(result.current.changeCount).toBe(before + 1)
  })

  it('leaves changeCount alone when the question is locked and the record returns false', async () => {
    mockIsChanging.mockReturnValue(false)
    mockRecordAnswer.mockReturnValue(false)
    const { result } = renderHook(() => useExamPipeline(makeOpts()))
    const before = result.current.changeCount
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    expect(result.current.changeCount).toBe(before)
  })
})
