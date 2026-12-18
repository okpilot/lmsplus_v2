import { describe, expect, it } from 'vitest'
import { answerInput } from './answer-input'

describe('answerInput', () => {
  it('builds a typed save input whose answer is the one given', () => {
    const input = answerInput({ questionId: 'q1', answer: { selectedOptionId: 'b' } })
    expect(input.questionId).toBe('q1')
    expect(input.answer).toEqual({ selectedOptionId: 'b' })
  })

  it('fills the fields the caller left out so two inputs differ only where asked', () => {
    const a = answerInput({ questionId: 'q1', answer: { selectedOptionId: 'a' } })
    const b = answerInput({ questionId: 'q1', answer: { selectedOptionId: 'b' } })
    expect({ ...a, answer: null }).toEqual({ ...b, answer: null })
  })
})
