import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnswerDock, AnswerDockProvider } from '../../answer-dock'
import { AnswerInput } from '../../answer-input'
import { FigureCardBody } from './figure-card-body'

type Props = Parameters<typeof FigureCardBody>[0]

afterEach(cleanup)

type Over = Partial<{
  isExam: boolean
  answering: boolean
  existingAnswer: unknown
  error: string | null
  questionType: string
  pendingOptionId: string | null
}>

function mount(over: Over = {}) {
  const handleSelectAnswer = vi.fn()
  const s = {
    question: {
      id: 'q1',
      question_number: 7,
      question_text: 'What generates lift?',
      question_type: over.questionType ?? 'multiple_choice',
    },
    isExam: over.isExam ?? false,
    answering: over.answering ?? false,
    existingAnswer: over.existingAnswer ?? null,
    error: over.error ?? null,
    handleSelectAnswer,
  }
  const ui = { pendingOptionId: 'pendingOptionId' in over ? over.pendingOptionId : 'opt-b' }
  render(
    <AnswerDockProvider>
      <FigureCardBody s={s as unknown as Props['s']} ui={ui as unknown as Props['ui']} />
    </AnswerDockProvider>,
  )
  return { handleSelectAnswer }
}

describe('figure card body', () => {
  it('shows the question stem', () => {
    mount()
    expect(screen.getByText('What generates lift?')).toBeInTheDocument()
  })

  it('submits the pending option once from the Submit button', async () => {
    const { handleSelectAnswer } = mount({ pendingOptionId: 'opt-b' })
    await userEvent.click(screen.getByTestId('submit-answer'))
    expect(handleSelectAnswer).toHaveBeenCalledTimes(1)
    expect(handleSelectAnswer).toHaveBeenCalledWith('opt-b')
  })

  it('disables Submit while no option is chosen', () => {
    mount({ pendingOptionId: null })
    expect(screen.getByTestId('submit-answer')).toBeDisabled()
  })

  it('shows Submit as busy while the answer is recorded', () => {
    mount({ answering: true })
    expect(screen.getByTestId('submit-answer')).toHaveAttribute('aria-busy', 'true')
  })

  it('labels the button Confirm Answer in an exam', () => {
    mount({ isExam: true })
    expect(screen.getByTestId('submit-answer')).toHaveTextContent('Confirm Answer')
  })

  it('hides Submit once the question is answered', () => {
    mount({ existingAnswer: { selected: 'opt-b' } })
    expect(screen.getByText('What generates lift?')).toBeInTheDocument()
    expect(screen.queryByTestId('submit-answer')).toBeNull()
  })

  it('hides Confirm Answer once the exam answer is confirmed', () => {
    mount({ isExam: true, existingAnswer: { selected: 'opt-b' } })
    expect(screen.getByText('What generates lift?')).toBeInTheDocument()
    expect(screen.queryByTestId('submit-answer')).toBeNull()
  })

  it('hides Submit for a short-answer question', () => {
    mount({ questionType: 'short_answer' })
    expect(screen.getByText('What generates lift?')).toBeInTheDocument()
    expect(screen.queryByTestId('submit-answer')).toBeNull()
  })

  it('shows a session error as an alert', () => {
    mount({ error: 'Could not save your answer' })
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save your answer')
  })

  it('has no Previous, Next or Skip button', () => {
    mount()
    expect(screen.getByTestId('submit-answer')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /previous|next|skip/i })).toBeNull()
  })
})

describe('figure card body with a short-answer question', () => {
  it('holds the short-answer input and submits its text once through its own Submit', async () => {
    const handleTextAnswer = vi.fn()
    const s = {
      isExam: false,
      answering: false,
      submitting: false,
      existingAnswer: undefined,
      currentFeedback: null,
      error: null,
      handleSelectAnswer: vi.fn(),
      handleTextAnswer,
      question: {
        id: 'q-sa',
        question_number: 7,
        question_text: 'What does ATC say?',
        question_image_url: null,
        options: [],
        question_type: 'short_answer',
        dialog_template: null,
        blanks_safe: null,
        ordering_items: null,
        diagram_config: null,
      },
    }
    render(
      <AnswerDockProvider>
        <AnswerDock>
          <AnswerInput s={s as never} />
        </AnswerDock>
        <div data-testid="card">
          <FigureCardBody
            s={s as unknown as Props['s']}
            ui={{ pendingOptionId: null } as unknown as Props['ui']}
          />
        </div>
      </AnswerDockProvider>,
    )
    const input = screen.getByTestId('short-answer-input')
    expect(screen.getByTestId('card')).toContainElement(input)
    await userEvent.type(input, 'cleared to land')
    await userEvent.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(handleTextAnswer).toHaveBeenCalledTimes(1)
    expect(handleTextAnswer).toHaveBeenCalledWith('cleared to land')
  })
})
