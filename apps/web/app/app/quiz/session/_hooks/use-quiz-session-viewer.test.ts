import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  state: vi.fn(),
  ui: vi.fn(),
  kb: vi.fn(),
  blocked: vi.fn(),
}))
vi.mock('./use-quiz-state', () => ({ useQuizState: (...a: unknown[]) => m.state(...a) }))
vi.mock('./use-quiz-runner-ui', () => ({ useQuizRunnerUI: (...a: unknown[]) => m.ui(...a) }))
vi.mock('./use-flagged-questions', () => ({ useFlaggedQuestions: () => ({}) }))
vi.mock('./use-quiz-timer', () => ({ useQuizTimer: () => ({}) }))
vi.mock('./use-unblocked-quiz-keyboard', () => ({
  useUnblockedQuizKeyboard: (...a: unknown[]) => m.kb(...a),
}))
vi.mock('./use-connection-state', () => ({ useConnectionBlocked: () => m.blocked() }))

import type { QuizSessionProps } from '../../session-types'
import { _resetSessionTakeover, markTakenOver } from '../_utils/session-takeover'
import { useQuizSession } from './use-quiz-session'

function run(over: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
  m.state.mockReturnValue({
    question: { options: [], question_image_url: 'x' },
    currentIndex: 0,
    isExam: false,
    showFinishDialog: false,
    ...over,
  })
  m.ui.mockReturnValue({ leave: { discoveryConfirmOpen: false }, setActiveTab: vi.fn() })
  return renderHook(() =>
    useQuizSession({
      mode: 'study',
      questions: [],
      startedAt: 'T',
      ...props,
    } as unknown as QuizSessionProps),
  )
}
const lastEnabled = () => {
  const last = m.kb.mock.calls.at(-1)
  return (last?.[0] as { enabled: boolean } | undefined)?.enabled
}

beforeEach(() => {
  vi.resetAllMocks()
  _resetSessionTakeover()
  m.kb.mockReturnValue({ highlightedOptionId: null })
  m.blocked.mockReturnValue(false)
})

describe('useQuizSession figure viewer', () => {
  it('pauses quiz shortcuts while the viewer is open and resumes after close', () => {
    const { result } = run()
    expect(lastEnabled()).toBe(true)
    act(() => result.current.tools.openViewer())
    expect(result.current.viewerVisible).toBe(true)
    expect(lastEnabled()).toBe(false)
    act(() => result.current.tools.closeViewer())
    expect(lastEnabled()).toBe(true)
  })

  it('does not show the viewer while the finish dialog is open', () => {
    const { result } = run({ showFinishDialog: true })
    act(() => result.current.tools.openViewer())
    expect(result.current.viewerAllowed).toBe(false)
    expect(result.current.viewerVisible).toBe(false)
  })

  it('does not show the viewer after the session is taken over', () => {
    markTakenOver('s1')
    const { result } = run({}, { sessionId: 's1' })
    act(() => result.current.tools.openViewer())
    expect(result.current.viewerAllowed).toBe(false)
    expect(result.current.viewerVisible).toBe(false)
  })

  it('does not show the viewer while the connection is blocked', () => {
    m.blocked.mockReturnValue(true)
    const { result } = run()
    act(() => result.current.tools.openViewer())
    expect(result.current.viewerAllowed).toBe(false)
    expect(result.current.viewerVisible).toBe(false)
  })

  it('closes the open viewer and resumes shortcuts when the next question has no figure', () => {
    const { result, rerender } = run()
    act(() => result.current.tools.openViewer())
    expect(result.current.tools.viewerOpen).toBe(true)
    m.state.mockReturnValue({
      question: { options: [], question_image_url: null },
      currentIndex: 1,
      isExam: false,
      showFinishDialog: false,
    })
    rerender()
    expect(result.current.viewerAllowed).toBe(false)
    expect(result.current.tools.viewerOpen).toBe(false)
    expect(lastEnabled()).toBe(true)
  })

  it('does not show the viewer on a question without a figure', () => {
    const { result } = run({ question: { options: [], question_image_url: null } })
    act(() => result.current.tools.openViewer())
    expect(result.current.viewerVisible).toBe(false)
    expect(lastEnabled()).toBe(true)
  })

  it('does not show the viewer on a diagram_label question that has an image', () => {
    const { result } = run({
      question: { options: [], question_image_url: 'x', question_type: 'diagram_label' },
    })
    act(() => result.current.tools.openViewer())
    expect(result.current.viewerAllowed).toBe(false)
    expect(result.current.viewerVisible).toBe(false)
    expect(lastEnabled()).toBe(true)
  })

  it('hides an open viewer when the question switches to a diagram_label question with an image', () => {
    const { result, rerender } = run()
    act(() => result.current.tools.openViewer())
    expect(result.current.viewerVisible).toBe(true)
    m.state.mockReturnValue({
      question: { options: [], question_image_url: 'x', question_type: 'diagram_label' },
      currentIndex: 1,
      isExam: false,
      showFinishDialog: false,
    })
    rerender()
    expect(result.current.viewerVisible).toBe(false)
    expect(lastEnabled()).toBe(true)
  })
})
