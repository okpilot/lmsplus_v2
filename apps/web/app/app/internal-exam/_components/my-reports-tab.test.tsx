import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mockPush = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}))

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    onClick,
    prefetch,
  }: {
    href: string
    children: React.ReactNode
    onClick?: (e: React.MouseEvent) => void
    prefetch?: boolean
  }) => (
    <a href={href} onClick={onClick} data-prefetch={String(prefetch)}>
      {children}
    </a>
  ),
}))

import type { InternalExamHistoryEntry } from '../queries'
import { MyReportsTab } from './my-reports-tab'

const originalTz = process.env.TZ
afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

const baseRow: InternalExamHistoryEntry = {
  id: 'sess-1',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  subjectShort: '010',
  startedAt: '2026-04-28T09:00:00.000Z',
  endedAt: '2026-04-28T09:30:00.000Z',
  scorePercentage: 87.5,
  passed: true,
  voidedAt: null,
  endReason: null,
  endActor: null,
  totalQuestions: 16,
  answeredCount: 15,
  attemptNumber: 2,
}

describe('MyReportsTab', () => {
  it('renders the empty state when there are no rows', () => {
    render(<MyReportsTab rows={[]} />)
    expect(screen.getByTestId('reports-empty')).toHaveTextContent(/no internal exam attempts yet/i)
  })

  it('renders the empty state with the shared empty part', () => {
    render(<MyReportsTab rows={[]} />)
    expect(screen.getByTestId('reports-empty')).toHaveAttribute('data-slot', 'empty')
  })

  it('renders the full subject name as a link to the report page with the session id', () => {
    render(<MyReportsTab rows={[baseRow]} />)
    const link = screen.getByRole('link', { name: 'Air Law' })
    expect(link.getAttribute('href')).toBe('/app/internal-exam/report?session=sess-1')
  })

  it('does not prefetch the report link', () => {
    render(<MyReportsTab rows={[baseRow]} />)
    expect(screen.getByRole('link', { name: 'Air Law' })).toHaveAttribute('data-prefetch', 'false')
  })

  it('falls back to the subject short code when there is no full name', () => {
    render(<MyReportsTab rows={[{ ...baseRow, subjectName: '' }]} />)
    const link = screen.getByRole('link', { name: '010' })
    expect(link.getAttribute('href')).toBe('/app/internal-exam/report?session=sess-1')
  })

  it('navigates to the report when the row is clicked', () => {
    mockPush.mockClear()
    render(<MyReportsTab rows={[baseRow]} />)
    const row = screen.getByTestId('report-row-sess-1')
    fireEvent.click(row)
    expect(mockPush).toHaveBeenCalledWith('/app/internal-exam/report?session=sess-1')
  })

  it('navigates to the report when Enter is pressed on a focused row', () => {
    mockPush.mockClear()
    render(<MyReportsTab rows={[baseRow]} />)
    const row = screen.getByTestId('report-row-sess-1')
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(mockPush).toHaveBeenCalledWith('/app/internal-exam/report?session=sess-1')
  })

  it('renders the attempt number prefixed with #', () => {
    render(<MyReportsTab rows={[baseRow]} />)
    expect(screen.getByText('#2')).toBeInTheDocument()
  })

  it('renders a dash instead of the attempt number when attemptNumber is null', () => {
    render(<MyReportsTab rows={[{ ...baseRow, attemptNumber: null }]} />)
    const row = screen.getByTestId('report-row-sess-1')
    expect(row.textContent).not.toMatch(/#/)
    expect(within(row).getAllByText('—').length).toBeGreaterThan(0)
  })

  it('renders the score rounded to a whole percent', () => {
    render(<MyReportsTab rows={[baseRow]} />)
    expect(screen.getByText('88%')).toBeInTheDocument()
  })

  it('renders Passed status text when passed is true', () => {
    render(<MyReportsTab rows={[baseRow]} />)
    expect(screen.getByText('Passed').querySelector('svg')).toHaveClass('text-success')
  })

  it('renders Failed status text when passed is false', () => {
    render(<MyReportsTab rows={[{ ...baseRow, passed: false }]} />)
    expect(screen.getByText('Failed').querySelector('svg')).toHaveClass('text-danger')
  })

  it('renders neither Passed nor Failed when passed is null', () => {
    render(<MyReportsTab rows={[{ ...baseRow, passed: null }]} />)
    expect(screen.queryByText('Passed')).toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
  })

  it('renders the answered/total count', () => {
    render(<MyReportsTab rows={[baseRow]} />)
    expect(screen.getByText('15/16')).toBeInTheDocument()
  })

  it('renders a dash when the score is null', () => {
    render(<MyReportsTab rows={[{ ...baseRow, scorePercentage: null }]} />)
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })

  it('renders the start time in UTC (day 15) under Pacific/Kiritimati', () => {
    process.env.TZ = 'Pacific/Kiritimati'
    const { container } = render(
      <MyReportsTab rows={[{ ...baseRow, startedAt: '2026-03-15T23:30:00Z' }]} />,
    )
    const body = container.querySelector('tbody')
    expect(body?.textContent).toContain('15/03/2026, 23:30')
    expect(body?.textContent).not.toContain('UTC')
  })

  it('labels the Started and Ended columns (UTC) in the header', () => {
    render(<MyReportsTab rows={[baseRow]} />)
    expect(screen.getByRole('columnheader', { name: 'Started (UTC)' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Ended (UTC)' })).toBeInTheDocument()
  })

  it('renders a dash instead of the answered count for a voided row', () => {
    render(<MyReportsTab rows={[{ ...baseRow, voidedAt: '2026-04-28T10:00:00.000Z' }]} />)
    expect(screen.queryByText(/15\//)).toBeNull()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })
})
