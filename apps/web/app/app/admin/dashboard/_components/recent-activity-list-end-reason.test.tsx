import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { RecentSession } from '../types'
import { RecentActivityList } from './recent-activity-list'

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}))
vi.mock('./student-table-helpers', () => ({ formatRelativeTime: () => '5m ago' }))

const session = (over: Record<string, unknown>) =>
  ({
    sessionId: 'sess-1',
    studentName: 'Alice',
    subjectName: 'Meteorology',
    mode: 'internal_exam',
    scorePercentage: null,
    endedAt: '2026-03-12T10:00:00Z',
    voidedAt: '2026-03-12T09:50:00Z',
    endReason: null,
    endActor: null,
    ...over,
  }) as unknown as RecentSession

describe('RecentActivityList end reason (AC C1)', () => {
  it('shows "Ended by invigilator", never Voided, for an invigilator misconduct end', () => {
    render(
      <RecentActivityList
        sessions={[session({ endReason: 'misconduct', endActor: 'invigilator' })]}
      />,
    )
    expect(screen.getByText('Ended by invigilator')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('shows "Ended by administrator", never Voided, for an admin misconduct end', () => {
    render(
      <RecentActivityList sessions={[session({ endReason: 'misconduct', endActor: 'admin' })]} />,
    )
    expect(screen.getByText('Ended by administrator')).toBeInTheDocument()
    expect(screen.queryByText('Ended by invigilator')).toBeNull()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('shows Voided for a technical end', () => {
    render(
      <RecentActivityList sessions={[session({ endReason: 'technical', endActor: 'admin' })]} />,
    )
    expect(screen.getByText('Voided')).toBeInTheDocument()
  })

  it('shows Voided for a null end reason', () => {
    render(<RecentActivityList sessions={[session({ endReason: null })]} />)
    expect(screen.getByText('Voided')).toBeInTheDocument()
  })
})
