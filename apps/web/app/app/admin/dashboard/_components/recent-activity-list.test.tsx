import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecentSession } from '../types'
import { RecentActivityList } from './recent-activity-list'

beforeEach(() => {
  vi.resetAllMocks()
})

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string
    children: React.ReactNode
    className?: string
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}))

// formatRelativeTime is imported from student-table-helpers — stub it to keep
// tests deterministic without depending on real date arithmetic.
vi.mock('./student-table-helpers', () => ({
  formatRelativeTime: () => '5m ago',
}))

function makeSession(overrides: Partial<RecentSession> = {}): RecentSession {
  return {
    sessionId: 'sess-1',
    studentName: 'Alice',
    subjectName: 'Meteorology',
    mode: 'quick_quiz',
    scorePercentage: 80,
    endedAt: '2026-03-12T10:00:00Z',
    voidedAt: null,
    endReason: null,
    endActor: null,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------

describe('RecentActivityList', () => {
  it('shows empty-state message when sessions array is empty', () => {
    render(<RecentActivityList sessions={[]} />)
    expect(screen.getByText('No sessions yet.')).toBeInTheDocument()
  })

  it('shows the empty note as centred inline text rather than a card', () => {
    render(<RecentActivityList sessions={[]} />)
    const note = screen.getByText('No sessions yet.')
    expect(note.closest('[data-slot="empty"]')).toBeNull()
    expect(note).toHaveClass('text-center')
  })

  it('renders the section title as a heading', () => {
    render(<RecentActivityList sessions={[]} />)
    expect(screen.getByRole('heading', { level: 2, name: 'Recent Activity' })).toHaveClass(
      'text-heading',
    )
  })

  it('does not render session links when sessions array is empty', () => {
    render(<RecentActivityList sessions={[]} />)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('renders a link for each session pointing to the correct href', () => {
    const sessions = [
      makeSession({ sessionId: 'sess-1' }),
      makeSession({ sessionId: 'sess-2', studentName: 'Bob' }),
    ]
    render(<RecentActivityList sessions={sessions} />)
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(2)
    expect(links[0]).toHaveAttribute('href', '/app/admin/dashboard/sessions/sess-1')
    expect(links[1]).toHaveAttribute('href', '/app/admin/dashboard/sessions/sess-2')
  })

  it('displays the student name', () => {
    render(<RecentActivityList sessions={[makeSession({ studentName: 'Alice' })]} />)
    expect(screen.getByText('Alice')).toBeInTheDocument()
  })

  it('displays "Unknown student" when studentName is null', () => {
    render(<RecentActivityList sessions={[makeSession({ studentName: null })]} />)
    expect(screen.getByText('Unknown student')).toBeInTheDocument()
  })

  it('displays the subject name', () => {
    render(<RecentActivityList sessions={[makeSession({ subjectName: 'Navigation' })]} />)
    expect(screen.getByText('Navigation')).toBeInTheDocument()
  })

  it('displays "Unknown subject" when subjectName is null', () => {
    render(<RecentActivityList sessions={[makeSession({ subjectName: null })]} />)
    expect(screen.getByText('Unknown subject')).toBeInTheDocument()
  })

  it('displays the session mode as muted text', () => {
    render(<RecentActivityList sessions={[makeSession({ mode: 'quick_quiz' })]} />)
    expect(screen.getByText('Study')).toBeInTheDocument()
  })

  it('displays the score percentage rounded when scorePercentage is a number', () => {
    render(<RecentActivityList sessions={[makeSession({ scorePercentage: 73.7 })]} />)
    expect(screen.getByText('74%')).toBeInTheDocument()
  })

  it.each([
    [90, 'var(--success)'],
    [70, 'var(--success)'],
    [60, 'var(--caution)'],
    [50, 'var(--caution)'],
    [49.9, 'var(--danger)'],
    [40, 'var(--danger)'],
  ])('colours a session score of %s with %s via inline style', (score, colour) => {
    render(<RecentActivityList sessions={[makeSession({ scorePercentage: score })]} />)
    const el = screen.getByText(`${Math.round(score)}%`)
    expect(el.style.color).toBe(colour)
    expect(el.className).not.toMatch(/text-(success|muted-foreground)/)
  })

  it('shows a dash placeholder when scorePercentage is null', () => {
    render(<RecentActivityList sessions={[makeSession({ scorePercentage: null })]} />)
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('shows "Voided" with no dash and no percent for a voided session', () => {
    render(
      <RecentActivityList
        sessions={[makeSession({ voidedAt: '2026-03-12T10:00:00Z', scorePercentage: null })]}
      />,
    )
    expect(screen.getByText('Voided')).toBeInTheDocument()
    expect(screen.queryByText('—')).toBeNull()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('displays the relative time from formatRelativeTime', () => {
    render(<RecentActivityList sessions={[makeSession()]} />)
    expect(screen.getByText('5m ago')).toBeInTheDocument()
  })
})
