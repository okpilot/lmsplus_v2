import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/app/admin/internal-exams',
  useSearchParams: () => new URLSearchParams('tab=sittings'),
}))
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}))

import { SittingsTable } from './sittings-table'

const row = (over: Record<string, unknown> = {}) => ({
  id: 'sit-1',
  scheduledAt: '2026-11-18T09:30:00.000Z',
  mode: 'remote',
  status: 'closed',
  invigilatorId: 'inv-1',
  invigilatorName: 'Ann Instructor',
  invigilatorActive: true,
  startedAt: null,
  closedAt: null,
  candidates: 5,
  entries: 4,
  entriesWithoutCode: 0,
  entriesFinished: 2,
  entriesAbsent: 1,
  entriesEnded: 1,
  endedAutomatically: false,
  ...over,
})

describe('SittingsTable ended count (AC 18)', () => {
  it('appends " · 1 ended" for a closed row with ended entries', () => {
    render(<SittingsTable rows={[row()] as never} />)
    expect(screen.getByText('4 exams · 2 finished · 1 absent · 1 ended')).toBeInTheDocument()
  })

  it('omits the ended part when entriesEnded is 0', () => {
    render(<SittingsTable rows={[row({ entries: 3, entriesEnded: 0 })] as never} />)
    expect(screen.getByText('3 exams · 2 finished · 1 absent')).toBeInTheDocument()
  })

  it('leaves a cancelled row unchanged', () => {
    render(
      <SittingsTable rows={[row({ status: 'cancelled', entries: 2, entriesEnded: 1 })] as never} />,
    )
    expect(screen.getByText('2 exams')).toBeInTheDocument()
  })
})
