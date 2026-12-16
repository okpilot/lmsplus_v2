import { describe, expect, it } from 'vitest'
import { slotAction } from './slot-action'

type S = Parameters<typeof slotAction>[0]
const s = (o: object): S => o as unknown as S
const MC = { question_type: 'multiple_choice' }

describe('slotAction — change a confirmed answer', () => {
  it('shows Change Answer for a confirmed exam multiple-choice answer', () => {
    expect(
      slotAction(
        s({ question: MC, existingAnswer: { x: 1 }, isExam: true, changing: false }),
        'question',
      ),
    ).toBe('change')
  })

  it('shows Keep saved answer and Confirm Answer while a change is open', () => {
    expect(
      slotAction(
        s({ question: MC, existingAnswer: { x: 1 }, isExam: true, changing: true }),
        'question',
      ),
    ).toBe('confirm-change')
  })

  it('keeps Next for a confirmed practice answer', () => {
    expect(
      slotAction(
        s({ question: MC, existingAnswer: { x: 1 }, isExam: false, changing: false }),
        'question',
      ),
    ).toBe('next')
  })
})
