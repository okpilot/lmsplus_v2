import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LookupErrorAlerts } from './lookup-error-alerts'

describe('LookupErrorAlerts', () => {
  it('warns that saved quizzes could not be loaded', () => {
    render(<LookupErrorAlerts examFailed={false} practiceFailed={false} savedFailed />)

    expect(screen.getByRole('alert').textContent).toMatch(/saved quizzes/i)
  })

  it('renders the lookup failure as a danger alert', () => {
    render(<LookupErrorAlerts examFailed practiceFailed={false} />)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveAttribute('data-slot', 'alert')
    expect(alert.className).toContain('bg-danger-soft')
    expect(alert.textContent).toContain("We couldn't check for active exams right now.")
  })

  it('shows no alert when every lookup succeeded', () => {
    render(<LookupErrorAlerts examFailed={false} practiceFailed={false} />)

    expect(screen.queryByRole('alert')).toBeNull()
  })
})
