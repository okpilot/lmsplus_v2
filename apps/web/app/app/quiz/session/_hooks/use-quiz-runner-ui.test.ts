import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockTab, mockUI, mockLeave, mockPreload } = vi.hoisted(() => ({
  mockPreload: vi.fn(),
  mockTab: vi.fn(),
  mockUI: vi.fn(),
  mockLeave: vi.fn(),
}))
vi.mock('./use-quiz-active-tab', () => ({ useQuizActiveTab: (...a: unknown[]) => mockTab(...a) }))
vi.mock('./use-preload-drag-inputs', () => ({
  usePreloadDragInputs: (...a: unknown[]) => mockPreload(...a),
}))
vi.mock('./use-quiz-ui', () => ({ useQuizUI: (...a: unknown[]) => mockUI(...a) }))
vi.mock('./use-quiz-leave-guard', () => ({
  useQuizLeaveGuard: (...a: unknown[]) => mockLeave(...a),
}))

import { useQuizRunnerUI } from './use-quiz-runner-ui'
import type { QuizState } from './use-quiz-state'

const setShowFinishDialog = vi.fn()
const baseState = {
  currentIndex: 2,
  isExam: false,
  feedback: new Map(),
  existingAnswer: undefined,
  submitted: { current: false },
  setShowFinishDialog,
} as unknown as QuizState

beforeEach(() => {
  vi.resetAllMocks()
  mockTab.mockReturnValue({ activeTab: 'explanation', setActiveTab: vi.fn() })
  mockUI.mockReturnValue({ pendingOptionId: 'opt-1', feedbackMap: new Map() })
  mockLeave.mockReturnValue({ pendingSelection: true })
})

describe('useQuizRunnerUI', () => {
  it('shows the chosen tab in study mode', () => {
    const { result } = renderHook(() =>
      useQuizRunnerUI(baseState, { isDiscovery: false, questions: [], takenOver: false }),
    )
    expect(result.current.effectiveTab).toBe('explanation')
    expect(mockUI).toHaveBeenCalledWith(expect.objectContaining({ activeTab: 'explanation' }))
  })

  it('pins the question tab in an exam', () => {
    const exam = { ...baseState, isExam: true } as QuizState
    const { result } = renderHook(() =>
      useQuizRunnerUI(exam, { isDiscovery: false, questions: [], takenOver: false }),
    )
    expect(result.current.effectiveTab).toBe('question')
    expect(result.current.activeTab).toBe('explanation')
  })

  it('feeds the leave guard the picked-but-unsubmitted option and the discovery flag', () => {
    const { result } = renderHook(() =>
      useQuizRunnerUI(baseState, { isDiscovery: true, questions: [], takenOver: false }),
    )
    expect(mockLeave).toHaveBeenCalledWith(
      expect.objectContaining({
        isDiscovery: true,
        pendingOptionId: 'opt-1',
        setShowFinishDialog,
      }),
    )
    expect(result.current.leave.pendingSelection).toBe(true)
  })

  it('passes the takeover flag to the leave guard', () => {
    renderHook(() =>
      useQuizRunnerUI(baseState, { isDiscovery: false, questions: [], takenOver: true }),
    )
    expect(mockLeave).toHaveBeenCalledWith(expect.objectContaining({ takenOver: true }))
  })

  const questions = [{ question_type: 'ordering' }]

  it.each([
    [false, undefined],
    [true, 'vfr_rt_exam'],
  ] as const)(
    'preloads drag inputs for the session questions (isExam=%s, %s)',
    (isExam, examMode) => {
      const state = { ...baseState, isExam, examMode } as QuizState
      renderHook(() => useQuizRunnerUI(state, { isDiscovery: false, questions, takenOver: false }))
      expect(mockPreload).toHaveBeenCalledWith(questions)
    },
  )

  it.each(['mock_exam', 'internal_exam'] as const)(
    'skips the drag input preload in %s',
    (examMode) => {
      const state = { ...baseState, isExam: true, examMode } as QuizState
      renderHook(() => useQuizRunnerUI(state, { isDiscovery: false, questions, takenOver: false }))
      expect(mockPreload).toHaveBeenCalledWith([])
    },
  )

  it('wires the current question into the tab hook and passes its comments on', () => {
    const comments = { comments: [], isLoading: false, error: null }
    mockTab.mockReturnValue({ activeTab: 'question', setActiveTab: vi.fn(), comments })
    const withQuestion = { ...baseState, question: { id: 'q-9' } } as unknown as QuizState
    const { result } = renderHook(() =>
      useQuizRunnerUI(withQuestion, { isDiscovery: false, questions: [], takenOver: false }),
    )
    expect(mockTab).toHaveBeenCalledWith(2, 'q-9')
    expect(result.current.comments).toBe(comments)
  })
})
