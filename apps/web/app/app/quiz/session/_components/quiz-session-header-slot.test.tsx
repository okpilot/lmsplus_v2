import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuizSessionProps } from '../../session-types'
import type { useQuizSession } from '../_hooks/use-quiz-session'
import { QuizSessionHeaderSlot } from './quiz-session-header-slot'

const header = vi.hoisted(() => vi.fn())
vi.mock('./quiz-session-header', () => ({
  QuizSessionHeader: (p: Record<string, unknown>) => {
    header(p)
    return <div data-testid="header" />
  },
}))

type Session = ReturnType<typeof useQuizSession>

const session = {
  s: { isExam: true, submitting: false, setShowFinishDialog: vi.fn(), openFinishDialog: vi.fn() },
  isDiscovery: false,
  ui: { activeTab: 'question', setActiveTab: vi.fn(), leave: { openExitConfirm: vi.fn() } },
  timer: { timerStart: 1234, handleTimeExpired: vi.fn() },
} as unknown as Session

const props = {
  examMode: 'internal_exam',
  mode: 'internal_exam',
  subjectName: 'Law',
  timeLimitSeconds: 3600,
  extraSeconds: 600,
} as unknown as QuizSessionProps

describe('QuizSessionHeaderSlot', () => {
  afterEach(() => {
    cleanup()
    header.mockClear()
  })

  it('forwards the time limit, extension and timer start', () => {
    render(<QuizSessionHeaderSlot props={props} session={session} />)
    expect(screen.getByTestId('header')).toBeTruthy()
    expect(header).toHaveBeenCalledWith(
      expect.objectContaining({ timeLimitSeconds: 3600, extraSeconds: 600, timerStart: 1234 }),
    )
  })

  it('opens the Finish dialog through openFinishDialog, not the raw setter', () => {
    render(<QuizSessionHeaderSlot props={props} session={session} />)
    const [headerProps] = header.mock.lastCall ?? [{ onFinishClick: () => {} }]
    ;(headerProps as { onFinishClick: () => void }).onFinishClick()
    expect(session.s.openFinishDialog).toHaveBeenCalledOnce()
    expect(session.s.setShowFinishDialog).not.toHaveBeenCalled()
  })
})
