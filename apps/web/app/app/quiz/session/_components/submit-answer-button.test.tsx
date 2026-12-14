import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SubmitAnswerButton } from './submit-answer-button'

afterEach(cleanup)

const base = { canSubmit: true, submitting: false, isExam: false, onSubmit: vi.fn() }

describe('SubmitAnswerButton', () => {
  it('reads Submit Answer in study mode and Confirm Answer in an exam', () => {
    const { rerender } = render(<SubmitAnswerButton {...base} />)
    expect(screen.getByTestId('submit-answer')).toHaveTextContent('Submit Answer')
    rerender(<SubmitAnswerButton {...base} isExam />)
    expect(screen.getByTestId('submit-answer')).toHaveTextContent('Confirm Answer')
  })

  it('is disabled until an option is chosen', () => {
    render(<SubmitAnswerButton {...base} canSubmit={false} />)
    expect(screen.getByTestId('submit-answer')).toBeDisabled()
  })

  it('is disabled and busy while submitting', () => {
    render(<SubmitAnswerButton {...base} submitting />)
    const b = screen.getByTestId('submit-answer')
    expect(b).toBeDisabled()
    expect(b).toHaveAttribute('aria-busy', 'true')
  })

  it('calls onSubmit once when clicked', async () => {
    const onSubmit = vi.fn()
    render(<SubmitAnswerButton {...base} onSubmit={onSubmit} />)
    await userEvent.click(screen.getByTestId('submit-answer'))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
