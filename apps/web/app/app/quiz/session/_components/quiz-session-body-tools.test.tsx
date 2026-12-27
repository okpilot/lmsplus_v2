import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuizSessionProps } from '../../session-types'
import type { useQuizSession } from '../_hooks/use-quiz-session'
import { QuizSessionBody } from './quiz-session-body'

vi.mock('../../_components/question-tabs', () => ({ QuestionTabs: () => <div /> }))
vi.mock('./quiz-session-grid', () => ({ QuizSessionGrid: () => <div /> }))
vi.mock('./tools/quiz-tools-host', () => ({
  QuizToolsHost: () => <div data-testid="tools-host" />,
}))
vi.mock('./quiz-question-card', () => ({
  QuizQuestionCard: ({ toolbox }: { toolbox?: ReactNode }) => (
    <div data-testid="card-header-slot">{toolbox}</div>
  ),
}))

type Session = ReturnType<typeof useQuizSession>

function makeSession(patch: { isExam: boolean; isDiscovery?: boolean }): Session {
  return {
    s: {
      isExam: patch.isExam,
      questionId: 'q1',
      answerSaves: { unsaved: 0, refusedNumbers: [], hasAnswers: false },
    },
    timer: { timeExpired: false },
    isDiscovery: patch.isDiscovery ?? false,
    tools: {
      calculatorOpen: false,
      openCalculator: vi.fn(),
      closeCalculator: vi.fn(),
      moveCalculator: vi.fn(),
    },
    ui: {
      activeTab: 'question',
      effectiveTab: 'question',
      setActiveTab: vi.fn(),
      pendingOptionId: null,
      handleSelectionChange: vi.fn(),
      feedbackMap: {},
    },
    flags: {
      isFlagged: vi.fn(() => false),
      isToggling: vi.fn(() => false),
      toggleFlag: vi.fn(),
      flaggedIds: [],
    },
    highlightedOptionId: null,
  } as unknown as Session
}

const props = { questions: [{ id: 'q1' }], userId: 'u1' } as unknown as QuizSessionProps

afterEach(cleanup)

describe('QuizSessionBody calculator toolbox', () => {
  it.each([
    ['study', { isExam: false }],
    ['mock or internal or VFR RT exam', { isExam: true }],
    ['discovery', { isExam: false, isDiscovery: true }],
  ])('puts the Calculator button in the card header for %s', (_mode, patch) => {
    render(<QuizSessionBody props={props} session={makeSession(patch)} />)
    expect(screen.getByRole('button', { name: 'Calculator' })).toBeInTheDocument()
    expect(screen.getByTestId('tools-host')).toBeInTheDocument()
  })
})
