import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { QuizState } from '../_hooks/use-quiz-state'
import type { Question } from './answer-input-controls'
import { McAnswer } from './answer-input-controls'

const QUESTION = {
  id: 'q-mc',
  question_type: 'multiple_choice',
  options: [
    { id: 'a', text: 'Option Alpha' },
    { id: 'b', text: 'Option Beta' },
  ],
} as unknown as Question

function state(overrides: Record<string, unknown>) {
  return {
    currentFeedback: null,
    submitting: false,
    isExam: true,
    changeCount: 0,
    existingAnswer: { selectedOptionId: 'a' },
    ...overrides,
  } as unknown as QuizState
}

describe('McAnswer — Saved answer mark while changing', () => {
  it('marks the stored option when the answer is known to be saved', () => {
    render(<McAnswer s={state({ changing: true, answerSaved: true })} question={QUESTION} />)
    expect(screen.getByTestId('option-a')).toHaveTextContent('Saved answer')
  })

  it('marks no option over an answer that is not known to be saved', () => {
    render(<McAnswer s={state({ changing: true, answerSaved: false })} question={QUESTION} />)
    expect(screen.getByTestId('option-a')).not.toHaveTextContent('Saved answer')
    expect(screen.getByTestId('option-b')).not.toHaveTextContent('Saved answer')
  })
})
