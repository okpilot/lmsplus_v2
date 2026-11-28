import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ReportBreakdown } from './report-breakdown'

vi.mock('./question-breakdown', () => ({
  QuestionBreakdown: () => <div>breakdown</div>,
}))

const props = { questions: [], page: 1, totalCount: 0, pageSize: 10 }

describe('ReportBreakdown', () => {
  it('renders nothing when voided', () => {
    render(<ReportBreakdown summary={{ voided: true }} {...props} />)
    expect(screen.queryByText('breakdown')).toBeNull()
  })

  it('renders the breakdown when not voided', () => {
    render(<ReportBreakdown summary={{ voided: false }} {...props} />)
    expect(screen.getByText('breakdown')).toBeTruthy()
  })
})
