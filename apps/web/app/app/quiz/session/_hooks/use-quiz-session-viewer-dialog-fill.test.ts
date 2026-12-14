import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ state: vi.fn(), ui: vi.fn() }))
vi.mock('./use-quiz-state', () => ({ useQuizState: (...a: unknown[]) => m.state(...a) }))
vi.mock('./use-quiz-runner-ui', () => ({ useQuizRunnerUI: (...a: unknown[]) => m.ui(...a) }))
vi.mock('./use-flagged-questions', () => ({ useFlaggedQuestions: () => ({}) }))
vi.mock('./use-quiz-timer', () => ({ useQuizTimer: () => ({}) }))
vi.mock('./use-unblocked-quiz-keyboard', () => ({
  useUnblockedQuizKeyboard: () => ({ highlightedOptionId: null }),
}))
vi.mock('./use-connection-state', () => ({ useConnectionBlocked: () => false }))

import type { QuizSessionProps } from '../../session-types'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { useQuizSession } from './use-quiz-session'

const base = { currentIndex: 0, isExam: false, showFinishDialog: false }

beforeEach(() => {
  vi.resetAllMocks()
  _resetSessionTakeover()
  m.ui.mockReturnValue({ leave: { discoveryConfirmOpen: false }, setActiveTab: vi.fn() })
})

describe('useQuizSession figure viewer on dialog_fill', () => {
  it('hides an open viewer when the question switches to a dialog_fill question with an image', () => {
    m.state.mockReturnValue({
      ...base,
      question: { options: [], question_image_url: 'x', question_type: 'multiple_choice' },
    })
    const { result, rerender } = renderHook(() =>
      useQuizSession({
        mode: 'study',
        questions: [],
        startedAt: 'T',
      } as unknown as QuizSessionProps),
    )
    act(() => result.current.tools.openViewer())
    expect(result.current.viewerVisible).toBe(true)
    m.state.mockReturnValue({
      ...base,
      currentIndex: 1,
      question: { options: [], question_image_url: 'x', question_type: 'dialog_fill' },
    })
    rerender()
    expect(result.current.viewerVisible).toBe(false)
  })
})
