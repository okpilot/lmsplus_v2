import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AnswerOptions } from './answer-options'

const OPTIONS = [
  { id: 'a', text: 'Option Alpha' },
  { id: 'b', text: 'Option Beta' },
]

describe('AnswerOptions — saved exam answer', () => {
  it('shows a confirmed exam answer grey, not in the blue pick style', () => {
    render(<AnswerOptions options={OPTIONS} disabled={false} isExam selectedOptionId="a" />)
    const btn = screen.getByTestId('option-a')
    expect(btn.className).not.toContain('border-primary')
    expect(btn.className).not.toContain('bg-primary')
    expect(btn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('marks the saved option with the words "Saved answer" while a change is open', () => {
    render(<AnswerOptions options={OPTIONS} disabled={false} isExam savedOptionId="a" />)
    expect(screen.getByTestId('option-a')).toHaveTextContent('Saved answer')
    expect(screen.getByTestId('option-b')).not.toHaveTextContent('Saved answer')
  })

  it('shows a new pick blue while the saved option stays marked', async () => {
    render(
      <AnswerOptions
        options={OPTIONS}
        disabled={false}
        isExam
        savedOptionId="a"
        onSelectionChange={() => undefined}
      />,
    )
    screen.getByTestId('option-b').click()
    expect(await screen.findByTestId('option-b')).toHaveAttribute('data-selected', 'true')
    expect(screen.getByTestId('option-a')).toHaveTextContent('Saved answer')
    expect(screen.getByTestId('option-a')).not.toHaveAttribute('data-selected')
  })
})

describe('AnswerOptions — restored pick', () => {
  it('shows the restored pick as selected on mount', () => {
    render(
      <AnswerOptions
        options={OPTIONS}
        disabled={false}
        isExam
        {...({ initialSelectedId: 'b' } as object)}
        onSelectionChange={() => undefined}
      />,
    )
    expect(screen.getByTestId('option-b')).toHaveAttribute('data-selected', 'true')
  })

  it('ignores the restored pick while the question is locked on its saved answer', () => {
    render(
      <AnswerOptions
        options={OPTIONS}
        disabled={false}
        isExam
        selectedOptionId="a"
        {...({ initialSelectedId: 'b' } as object)}
      />,
    )
    expect(screen.getByTestId('option-b')).not.toHaveAttribute('data-selected')
    expect(screen.getByTestId('option-a').className).not.toContain('border-primary')
  })
})
