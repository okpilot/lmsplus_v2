import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AnswerOptions } from './answer-options'

const OPTIONS = [
  { id: 'a', text: 'Option Alpha' },
  { id: 'b', text: 'Option Beta' },
]

describe('AnswerOptions — focus when a change opens', () => {
  it('focuses the saved option when the options mount for a change', () => {
    render(<AnswerOptions options={OPTIONS} disabled={false} isExam savedOptionId="b" />)
    expect(screen.getByTestId('option-b')).toHaveFocus()
  })

  it('takes no focus when no change is open', () => {
    render(<AnswerOptions options={OPTIONS} disabled={false} isExam selectedOptionId="b" />)
    expect(screen.getByTestId('option-b')).not.toHaveFocus()
  })
})
