import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AnswerSavedCue } from './answer-saved-cue'

afterEach(cleanup)

const cue = () => screen.getByTestId('answer-saved-cue')

describe('AnswerSavedCue', () => {
  it('says "Answer saved" in a status region once the answer is saved', () => {
    render(<AnswerSavedCue saved />)
    expect(cue()).toHaveAttribute('role', 'status')
    expect(cue()).toHaveTextContent('Answer saved')
  })

  it('stays empty while the answer is not saved', () => {
    render(<AnswerSavedCue saved={false} />)
    expect(cue()).toHaveAttribute('role', 'status')
    expect(cue().textContent).toBe('')
  })

  it('loses the text when a saved answer is dropped again', () => {
    const { rerender } = render(<AnswerSavedCue saved />)
    expect(cue().textContent).toBe('Answer saved')
    rerender(<AnswerSavedCue saved={false} />)
    expect(cue().textContent).toBe('')
  })

  it('shows the text when a running save ends saved', () => {
    const { rerender } = render(<AnswerSavedCue saved={false} />)
    expect(cue().textContent).toBe('')
    rerender(<AnswerSavedCue saved />)
    expect(cue().textContent).toBe('Answer saved')
  })
})
