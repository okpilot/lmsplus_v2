import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DialogSummary, ErrorLine } from './dialog-summary'

describe('the notice of an exam whose time is over', () => {
  const AUTOMATIC = 'Time expired! Your answers will be submitted automatically.'
  const NOT_SUBMITTED = 'Time expired! The exam is not submitted yet.'

  it.each([
    [
      'the automatic submit failed',
      { failed: true, submitting: false, countdown: 0 },
      NOT_SUBMITTED,
    ],
    ['a submit runs after a failure', { failed: true, submitting: true, countdown: 0 }, AUTOMATIC],
    ['no submit failed', { failed: false, submitting: false, countdown: 0 }, AUTOMATIC],
    [
      'the countdown runs after an older failure',
      { failed: true, submitting: false, countdown: 7 },
      `${AUTOMATIC}Auto-submitting in 7s...`,
    ],
  ])('says what happens with the exam when %s', (_name, state, text) => {
    render(<DialogSummary answeredCount={1} totalQuestions={2} isExam timeExpired {...state} />)
    expect(screen.getByRole('alert').textContent).toBe(text)
  })
})

describe('ErrorLine', () => {
  it('shows the message as an alert', () => {
    render(<ErrorLine message="Something failed" />)
    expect(screen.getByRole('alert')).toHaveTextContent('Something failed')
  })

  it('renders the message as a field error', () => {
    render(<ErrorLine message="Something failed" />)
    expect(screen.getByRole('alert')).toHaveAttribute('data-slot', 'field-error')
  })

  it.each([null, undefined, ''])('renders nothing for an empty message (%s)', (message) => {
    const { container } = render(<ErrorLine message={message} />)
    expect(container).toBeEmptyDOMElement()
  })
})
