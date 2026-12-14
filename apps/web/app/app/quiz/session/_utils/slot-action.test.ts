import { describe, expect, it } from 'vitest'
import { slotAction } from './slot-action'

type S = Parameters<typeof slotAction>[0]
const s = (o: object): S => o as unknown as S

describe('slotAction', () => {
  it('shows Submit for an unanswered multiple-choice question on the question tab', () => {
    expect(slotAction(s({ question: { question_type: 'multiple_choice' } }), 'question')).toBe(
      'submit',
    )
  })

  it('keeps Submit mounted while the answer is being recorded', () => {
    expect(
      slotAction(
        s({
          question: { question_type: 'multiple_choice' },
          answering: true,
          existingAnswer: { x: 1 },
        }),
        'explanation',
      ),
    ).toBe('submit')
  })

  it('shows Next once the question is answered', () => {
    expect(
      slotAction(
        s({ question: { question_type: 'multiple_choice' }, existingAnswer: { x: 1 } }),
        'question',
      ),
    ).toBe('next')
  })

  it('shows no action for a short-answer question', () => {
    expect(slotAction(s({ question: { question_type: 'short_answer' } }), 'question')).toBe('none')
  })
})
