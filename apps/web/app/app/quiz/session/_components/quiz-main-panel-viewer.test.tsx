import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuizState } from '../_hooks/use-quiz-state'
import { QuizMainPanel } from './quiz-main-panel'

const NO_COMMENTS = {
  comments: [],
  isLoading: false,
  error: null,
  addComment: vi.fn(),
  removeComment: vi.fn(),
}

vi.mock('@/app/app/_components/question-card', () => ({
  QuestionCard: ({ onOpenFigure }: { onOpenFigure?: (from: HTMLElement) => void }) => (
    <div data-testid="question-card" data-has-open={String(onOpenFigure !== undefined)} />
  ),
}))
vi.mock('./answer-input', () => ({ AnswerInput: () => <div /> }))
vi.mock('./quiz-tab-content', () => ({ QuizTabContent: () => <div data-testid="tab" /> }))

afterEach(cleanup)

function state(type: string, image: string | null = 'https://x/y.png'): QuizState {
  return {
    question: {
      id: 'q1',
      question_text: 't',
      question_image_url: image,
      question_type: type,
      options: [],
    },
    questionId: 'q1',
    error: null,
  } as unknown as QuizState
}

const open = vi.fn()
const hasOpen = () => screen.getByTestId('question-card').getAttribute('data-has-open')

describe('QuizMainPanel figure viewer entry', () => {
  it('passes the open handler to the question card for a multiple-choice figure', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={state('multiple_choice')}
        activeTab="question"
        userId="u"
        onOpenFigure={open}
      />,
    )
    expect(hasOpen()).toBe('true')
  })

  it('offers no viewer entry for a diagram_label question', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={state('diagram_label')}
        activeTab="question"
        userId="u"
        onOpenFigure={open}
      />,
    )
    expect(hasOpen()).toBe('false')
  })

  it('offers no viewer entry when the question has no figure', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={state('multiple_choice', null)}
        activeTab="question"
        userId="u"
        onOpenFigure={open}
      />,
    )
    expect(hasOpen()).toBe('false')
  })

  it('offers no viewer entry when the parent withholds the handler', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={state('multiple_choice')}
        activeTab="question"
        userId="u"
      />,
    )
    expect(hasOpen()).toBe('false')
  })

  it('renders no question card on the explanation tab', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={state('multiple_choice')}
        activeTab="explanation"
        userId="u"
        onOpenFigure={open}
      />,
    )
    expect(screen.queryByTestId('question-card')).toBeNull()
    expect(screen.getByTestId('tab')).toBeInTheDocument()
  })
})
