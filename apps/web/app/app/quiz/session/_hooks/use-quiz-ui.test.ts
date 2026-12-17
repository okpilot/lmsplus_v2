import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerFeedback } from '../../types'
import { useQuizUI } from './use-quiz-ui'

// ---- Fixtures ---------------------------------------------------------------

const Q1_ID = '00000000-0000-4000-a000-000000000011'
const Q2_ID = '00000000-0000-4000-a000-000000000022'
const OPT_A = 'opt-a'

type McFeedback = Extract<AnswerFeedback, { questionType: 'multiple_choice' }>

function makeFeedback(overrides?: Partial<McFeedback>): AnswerFeedback {
  return {
    questionType: 'multiple_choice',
    isCorrect: true,
    correctOptionId: OPT_A,
    explanationText: null,
    explanationImageUrl: null,
    ...overrides,
  }
}

function renderUI(
  opts: Partial<Parameters<typeof useQuizUI>[0]> & {
    feedback?: Map<string, AnswerFeedback>
  } = {},
) {
  const defaults = {
    feedback: new Map<string, AnswerFeedback>(),
    currentIndex: 0,
  }
  return renderHook((props: Parameters<typeof useQuizUI>[0]) => useQuizUI(props), {
    initialProps: { ...defaults, ...opts } as Parameters<typeof useQuizUI>[0],
  })
}

// ---- Lifecycle ---------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

// ---- feedbackMap (memo) ------------------------------------------------------

describe('useQuizUI — feedbackMap', () => {
  it('returns an empty map when no feedback entries are present', () => {
    const { result } = renderUI()
    expect(result.current.feedbackMap.size).toBe(0)
  })

  it('projects each feedback entry to { isCorrect } only', () => {
    const feedback = new Map([[Q1_ID, makeFeedback({ isCorrect: true })]])
    const { result } = renderUI({ feedback })

    const entry = result.current.feedbackMap.get(Q1_ID)
    expect(entry).toEqual({ isCorrect: true })
    // correctOptionId and explanationText must NOT be exposed
    expect(entry).not.toHaveProperty('correctOptionId')
    expect(entry).not.toHaveProperty('explanationText')
  })

  it('returns false for isCorrect when the feedback records an incorrect answer', () => {
    const feedback = new Map([[Q1_ID, makeFeedback({ isCorrect: false })]])
    const { result } = renderUI({ feedback })

    expect(result.current.feedbackMap.get(Q1_ID)?.isCorrect).toBe(false)
  })

  it('projects multiple feedback entries independently', () => {
    const feedback = new Map([
      [Q1_ID, makeFeedback({ isCorrect: true })],
      [Q2_ID, makeFeedback({ isCorrect: false })],
    ])
    const { result } = renderUI({ feedback })

    expect(result.current.feedbackMap.get(Q1_ID)?.isCorrect).toBe(true)
    expect(result.current.feedbackMap.get(Q2_ID)?.isCorrect).toBe(false)
  })
})

// ---- pendingOptionId / handleSelectionChange --------------------------------

describe('useQuizUI — pendingOptionId and handleSelectionChange', () => {
  it('starts with pendingOptionId as null', () => {
    const { result } = renderUI()
    expect(result.current.pendingOptionId).toBeNull()
  })

  it('updates pendingOptionId when handleSelectionChange is called with an id', () => {
    const { result } = renderUI()

    act(() => {
      result.current.handleSelectionChange(OPT_A)
    })

    expect(result.current.pendingOptionId).toBe(OPT_A)
  })

  it('clears pendingOptionId when handleSelectionChange is called with null', () => {
    const { result } = renderUI()

    act(() => {
      result.current.handleSelectionChange(OPT_A)
    })
    act(() => {
      result.current.handleSelectionChange(null)
    })

    expect(result.current.pendingOptionId).toBeNull()
  })

  it('resets pendingOptionId to null when currentIndex changes', () => {
    const { result, rerender } = renderUI({ currentIndex: 0 })

    act(() => {
      result.current.handleSelectionChange(OPT_A)
    })
    expect(result.current.pendingOptionId).toBe(OPT_A)

    rerender({
      feedback: new Map(),
      currentIndex: 1,
    })

    expect(result.current.pendingOptionId).toBeNull()
  })

  it('does not reset pendingOptionId when a prop other than currentIndex changes', () => {
    const { result, rerender } = renderUI({ currentIndex: 0 })

    act(() => {
      result.current.handleSelectionChange(OPT_A)
    })

    rerender({
      feedback: new Map(),
      currentIndex: 0, // feedback changed, index did not
    })

    expect(result.current.pendingOptionId).toBe(OPT_A)
  })
})

describe('useQuizUI — result', () => {
  it('returns no separate submit flag', () => {
    const { result } = renderUI()
    expect(result.current).not.toHaveProperty('canSubmitAnswer')
  })
})

describe('useQuizUI — tab change (#1676)', () => {
  it('clears pendingOptionId after the tab leaves Question and returns', () => {
    const base = { feedback: new Map<string, AnswerFeedback>(), currentIndex: 0 }
    const { result, rerender } = renderHook(
      (props: Record<string, unknown>) => useQuizUI(props as Parameters<typeof useQuizUI>[0]),
      { initialProps: { ...base, activeTab: 'question' } },
    )
    act(() => {
      result.current.handleSelectionChange(OPT_A)
    })
    expect(result.current.pendingOptionId).toBe(OPT_A)
    rerender({ ...base, activeTab: 'explanation' })
    rerender({ ...base, activeTab: 'question' })
    expect(result.current.pendingOptionId).toBeNull()
  })
})

describe('useQuizUI — change a confirmed answer', () => {
  it('clears the pick in the same render when the change counter moves', () => {
    const { result, rerender } = renderUI()
    act(() => result.current.handleSelectionChange('opt-b'))
    expect(result.current.pendingOptionId).toBe('opt-b')
    rerender({
      feedback: new Map<string, AnswerFeedback>(),
      currentIndex: 0,
      changeCount: 1,
    } as unknown as Parameters<typeof useQuizUI>[0])
    expect(result.current.pendingOptionId).toBeNull()
  })
})

describe('useQuizUI — practice retry after a failed check', () => {
  it('keeps the pick when the question, tab and change count stay the same', () => {
    const { result, rerender } = renderUI()
    act(() => result.current.handleSelectionChange('opt-b'))
    rerender({
      feedback: new Map<string, AnswerFeedback>(),
      currentIndex: 0,
    } as unknown as Parameters<typeof useQuizUI>[0])
    expect(result.current.pendingOptionId).toBe('opt-b')
  })
})

// ---- Unconfirmed picks ------------------------------------------------------

const QUESTION_IDS = ['q1', 'q2', 'q3']

function savedAnswers(entries: Record<string, string>) {
  return new Map(
    Object.entries(entries).map(([id, opt]) => [id, { selectedOptionId: opt, responseTimeMs: 1 }]),
  )
}

function renderExam(opts: Record<string, unknown> = {}) {
  return renderHook((props: Parameters<typeof useQuizUI>[0]) => useQuizUI(props), {
    initialProps: {
      feedback: new Map<string, AnswerFeedback>(),
      currentIndex: 0,
      questionId: 'q1',
      answers: savedAnswers({ q1: 'a' }),
      isExam: true,
      changeCount: 0,
      questionIds: QUESTION_IDS,
      ...opts,
    } as unknown as Parameters<typeof useQuizUI>[0],
  })
}

type Rerender = ReturnType<typeof renderExam>['rerender']
function rerenderWith(rerender: Rerender, props: Record<string, unknown>) {
  rerender({
    feedback: new Map<string, AnswerFeedback>(),
    changeCount: 0,
    questionIds: QUESTION_IDS,
    ...props,
  } as unknown as Parameters<typeof useQuizUI>[0])
}

describe('useQuizUI — unconfirmed picks in an exam', () => {
  it('keeps a pick unconfirmed after the student moves to another question', () => {
    const { result, rerender } = renderExam()
    act(() => result.current.handleSelectionChange('b'))
    rerenderWith(rerender, {
      currentIndex: 1,
      questionId: 'q2',
      answers: savedAnswers({ q1: 'a' }),
      isExam: true,
    })
    expect(result.current.pendingOptionId).toBeNull()
    rerenderWith(rerender, {
      currentIndex: 0,
      questionId: 'q1',
      answers: savedAnswers({ q1: 'a' }),
      isExam: true,
    })
    expect(result.current.pendingOptionId).toBe('b')
  })

  it('lists the 1-based numbers of questions whose pick was not confirmed', () => {
    const { result, rerender } = renderExam()
    act(() => result.current.handleSelectionChange('b'))
    rerenderWith(rerender, {
      currentIndex: 1,
      questionId: 'q2',
      answers: savedAnswers({ q1: 'a' }),
      isExam: true,
    })
    act(() => result.current.handleSelectionChange('c'))
    expect(result.current.unconfirmedNumbers).toEqual([1, 2])
  })

  it('drops the pick when the change count moves', () => {
    const { result, rerender } = renderExam()
    act(() => result.current.handleSelectionChange('b'))
    expect(result.current.unconfirmedNumbers).toEqual([1])
    rerenderWith(rerender, {
      currentIndex: 0,
      questionId: 'q1',
      answers: savedAnswers({ q1: 'a' }),
      isExam: true,
      changeCount: 1,
    })
    expect(result.current.pendingOptionId).toBeNull()
    expect(result.current.unconfirmedNumbers).toEqual([])
  })

  it('clears the mark when another option is confirmed, and keeps the pick after a rollback', () => {
    const { result, rerender } = renderExam()
    act(() => result.current.handleSelectionChange('b'))
    rerenderWith(rerender, {
      currentIndex: 0,
      questionId: 'q1',
      answers: savedAnswers({ q1: 'c' }),
      isExam: true,
    })
    expect(result.current.unconfirmedNumbers).toEqual([])
    rerenderWith(rerender, {
      currentIndex: 0,
      questionId: 'q1',
      answers: savedAnswers({ q1: 'a' }),
      isExam: true,
    })
    expect(result.current.pendingOptionId).toBe('b')
    expect(result.current.unconfirmedNumbers).toEqual([1])
  })

  it('shows no notice before markWarned and the changed notice after it', () => {
    const { result } = renderExam()
    act(() => result.current.handleSelectionChange('b'))
    expect(result.current.unconfirmedNotice).toBeNull()
    act(() => result.current.markWarned())
    expect(result.current.unconfirmedNotice).toBe('changed')
  })

  it('shows no notice while the change of the question is open, and shows it again once closed', () => {
    const { result, rerender } = renderExam()
    act(() => result.current.handleSelectionChange('b'))
    act(() => result.current.markWarned())
    expect(result.current.unconfirmedNotice).toBe('changed')
    rerenderWith(rerender, {
      currentIndex: 0,
      questionId: 'q1',
      answers: savedAnswers({ q1: 'a' }),
      isExam: true,
      changing: true,
    })
    expect(result.current.unconfirmedNotice).toBeNull()
    rerenderWith(rerender, {
      currentIndex: 0,
      questionId: 'q1',
      answers: savedAnswers({ q1: 'a' }),
      isExam: true,
      changing: false,
    })
    expect(result.current.unconfirmedNotice).toBe('changed')
  })

  it('shows the first-pick notice for a question with no saved answer', () => {
    const { result } = renderExam({ answers: new Map(), currentIndex: 1, questionId: 'q2' })
    act(() => result.current.handleSelectionChange('b'))
    act(() => result.current.markWarned())
    expect(result.current.unconfirmedNotice).toBe('first')
  })

  it('reports no unconfirmed numbers in study mode even with a pick', () => {
    const { result } = renderExam({ isExam: false })
    act(() => result.current.handleSelectionChange('b'))
    expect(result.current.pendingOptionId).toBe('b')
    expect(result.current.unconfirmedNumbers).toEqual([])
  })

  it('clears the pick on question change in study mode', () => {
    const { result, rerender } = renderExam({ isExam: false })
    act(() => result.current.handleSelectionChange('b'))
    rerenderWith(rerender, {
      currentIndex: 1,
      questionId: 'q2',
      answers: savedAnswers({ q1: 'a' }),
      isExam: false,
    })
    rerenderWith(rerender, {
      currentIndex: 0,
      questionId: 'q1',
      answers: savedAnswers({ q1: 'a' }),
      isExam: false,
    })
    expect(result.current.pendingOptionId).toBeNull()
  })
})
