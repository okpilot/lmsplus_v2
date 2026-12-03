import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./question-breakdown', () => ({
  QuestionBreakdown: () => <div data-testid="question-breakdown" />,
}))

import { StaffReportBreakdown } from './staff-report-breakdown'

const LINE = 'Voided before hand-in. No answers were submitted.'
const base = { questions: [], page: 1, pageSize: 10 }

describe('StaffReportBreakdown', () => {
  it('renders the voided-before-hand-in line and no breakdown when voided with no answers', () => {
    render(<StaffReportBreakdown {...base} summary={{ voided: true }} totalCount={0} />)
    expect(screen.getByText(LINE)).toBeInTheDocument()
    expect(screen.queryByTestId('question-breakdown')).not.toBeInTheDocument()
  })

  it('renders the breakdown and no line when voided with at least one answer', () => {
    render(<StaffReportBreakdown {...base} summary={{ voided: true }} totalCount={1} />)
    expect(screen.getByTestId('question-breakdown')).toBeInTheDocument()
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })

  it('renders the breakdown and no line when not voided with no answers', () => {
    render(<StaffReportBreakdown {...base} summary={{ voided: false }} totalCount={0} />)
    expect(screen.getByTestId('question-breakdown')).toBeInTheDocument()
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })
})
