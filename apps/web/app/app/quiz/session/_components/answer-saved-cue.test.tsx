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

describe('AnswerSavedCue — while changing', () => {
  it('says the saved answer counts until a new one is confirmed, and can take focus', () => {
    render(<AnswerSavedCue saved changing />)
    expect(cue()).toHaveTextContent('Your saved answer counts until you confirm a new one.')
    expect(cue()).toHaveAttribute('tabindex', '-1')
  })

  it('says nothing while changing over an answer that is not known to be saved', () => {
    render(<AnswerSavedCue saved={false} changing />)
    expect(cue().textContent).toBe('')
  })
})

describe('AnswerSavedCue — sending', () => {
  it('T6: shows the sending text in the status region while a save is in flight', () => {
    render(<AnswerSavedCue saved={false} saving="Sending answer B…" />)
    expect(cue()).toHaveAttribute('role', 'status')
    expect(cue()).toHaveTextContent('Sending answer B…')
  })

  it('shows the sending text and not "Answer saved" when both are set', () => {
    render(<AnswerSavedCue saved saving="Sending answer B…" />)
    expect(cue().textContent).toBe('Sending answer B…')
  })

  it('goes back to the saved text when the save ends', () => {
    const { rerender } = render(<AnswerSavedCue saved={false} saving="Sending answer B…" />)
    rerender(<AnswerSavedCue saved saving={null} />)
    expect(cue().textContent).toBe('Answer saved')
  })

  it('says nothing about sending while the student changes the answer', () => {
    render(<AnswerSavedCue saved changing saving="Sending answer B…" />)
    expect(cue()).toHaveTextContent('Your saved answer counts until you confirm a new one.')
  })
})
