import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuizState } from '../_hooks/use-quiz-state'
import { AnswerDockProvider, AnswerSlot } from './answer-dock'
import { QuizMainPanel } from './quiz-main-panel'

const NO_COMMENTS = {
  comments: [],
  isLoading: false,
  error: null,
  addComment: vi.fn(),
  removeComment: vi.fn(),
}

vi.mock('@/app/app/_components/question-card', () => ({ QuestionCard: () => <div /> }))
vi.mock('./answer-input', () => ({ AnswerInput: () => <div data-testid="answer-input" /> }))
vi.mock('./quiz-tab-content', () => ({ QuizTabContent: () => <div data-testid="tab" /> }))

afterEach(cleanup)

type Over = {
  isExam: boolean
  answerSaved: boolean
  questionId?: string
  picked?: string
  savingText?: string | null
}

function state({
  isExam,
  answerSaved,
  questionId = 'q1',
  picked = 'opt-a',
  savingText = null,
}: Over): QuizState {
  return {
    question: {
      id: questionId,
      question_text: 't',
      question_image_url: null,
      question_type: 'multiple_choice',
      options: [],
    },
    questionId,
    existingAnswer: { selectedOptionId: picked, responseTimeMs: 1 },
    isExam,
    answerSaved,
    savingText,
    error: null,
  } as unknown as QuizState
}

const panel = (s: QuizState) => (
  <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="u" />
)
const cueText = () => screen.getByTestId('answer-saved-cue').textContent

describe('QuizMainPanel — sending cue', () => {
  it('T6: shows the sending text in the same status region while the save is in flight', () => {
    render(panel(state({ isExam: true, answerSaved: false, savingText: 'Sending answer B…' })))
    expect(cueText()).toBe('Sending answer B…')
    expect(screen.getByTestId('answer-saved-cue')).toHaveAttribute('role', 'status')
  })

  it('shows no sending text outside an exam', () => {
    render(panel(state({ isExam: false, answerSaved: false, savingText: 'Sending answer B…' })))
    expect(screen.queryByTestId('answer-saved-cue')).toBeNull()
  })
})

describe('QuizMainPanel answer saved cue', () => {
  it('says "Answer saved" in an exam when the answer is saved', () => {
    render(panel(state({ isExam: true, answerSaved: true })))
    expect(cueText()).toBe('Answer saved')
  })

  it('shows no text in an exam while the answer is not saved', () => {
    render(panel(state({ isExam: true, answerSaved: false })))
    expect(cueText()).toBe('')
  })

  it('shows each question its own saved state when the student moves on', () => {
    const { rerender } = render(panel(state({ isExam: true, answerSaved: true, questionId: 'q1' })))
    expect(cueText()).toBe('Answer saved')
    rerender(panel(state({ isExam: true, answerSaved: false, questionId: 'q2' })))
    expect(cueText()).toBe('')
    rerender(panel(state({ isExam: true, answerSaved: true, questionId: 'q1' })))
    expect(cueText()).toBe('Answer saved')
  })

  it('renders no cue at all outside an exam, even if the state claims saved', () => {
    render(panel(state({ isExam: false, answerSaved: true })))
    expect(screen.getByTestId('answer-input')).toBeInTheDocument()
    expect(screen.queryByTestId('answer-saved-cue')).toBeNull()
    expect(screen.queryByText('Answer saved')).toBeNull()
  })

  it('renders identical cue markup for two different answers, with no correctness in it', () => {
    const first = render(panel(state({ isExam: true, answerSaved: true, picked: 'right' })))
    const htmlA = screen.getByTestId('answer-saved-cue').outerHTML
    first.unmount()
    render(panel(state({ isExam: true, answerSaved: true, picked: 'wrong' })))
    const htmlB = screen.getByTestId('answer-saved-cue').outerHTML
    expect(htmlB).toBe(htmlA)
    expect(htmlA).toContain('Answer saved')
    expect(htmlA).not.toMatch(/correct|wrong|right|incorrect/i)
  })

  it('moves the cue into the figure viewer slot together with the answer control', () => {
    render(
      <AnswerDockProvider>
        <QuizMainPanel
          comments={NO_COMMENTS}
          s={state({ isExam: true, answerSaved: true })}
          activeTab="question"
          userId="u"
        />
        <div data-testid="card">
          <AnswerSlot />
        </div>
      </AnswerDockProvider>,
    )
    expect(screen.getByTestId('card')).toContainElement(screen.getByTestId('answer-input'))
    expect(screen.getByTestId('card')).toContainElement(screen.getByTestId('answer-saved-cue'))
  })

  it('places the cue after the answer control', () => {
    render(panel(state({ isExam: true, answerSaved: true })))
    const input = screen.getByTestId('answer-input')
    const el = screen.getByTestId('answer-saved-cue')
    expect(input.compareDocumentPosition(el)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})
