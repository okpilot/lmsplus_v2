import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockReplace = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: mockReplace }),
  usePathname: () => '/app/invigilation',
  useSearchParams: () => new URLSearchParams(window.location.search),
}))

import { SittingsTabs } from './sittings-tabs'

const ROW = {
  id: 'sit-1',
  scheduledAt: '2026-11-20T09:30:00Z',
  status: 'closed',
  mode: 'remote',
  invigilatorName: 'Ann',
  candidates: 1,
  unstartedCodes: 0,
  running: 0,
  finished: 1,
}

function view(scope: string, totalCount: number, rows: unknown[] = [ROW], page = 1) {
  const props = {
    scope: scope as never,
    rows: rows as never,
    totalCount,
    page,
    role: 'instructor' as const,
  }
  return render(<SittingsTabs {...props} />)
}

beforeEach(() => {
  mockReplace.mockReset()
  window.history.replaceState({}, '', '/app/invigilation')
})

describe('SittingsTabs', () => {
  it('offers the Today, Upcoming and Past tabs', () => {
    view('today', 1)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Today',
      'Upcoming',
      'Past',
    ])
  })

  it('sets ?tab= and clears ?page= when switching to Upcoming', () => {
    window.history.replaceState({}, '', '/app/invigilation?tab=past&page=2')
    view('past', 60)
    fireEvent.click(screen.getByRole('tab', { name: 'Upcoming' }))
    const url = mockReplace.mock.calls.at(-1)?.[0] as string
    expect(url).toContain('tab=upcoming')
    expect(url).not.toContain('page=')
  })

  it('removes ?tab= when switching to Today', () => {
    window.history.replaceState({}, '', '/app/invigilation?tab=upcoming&page=3')
    view('upcoming', 1)
    fireEvent.click(screen.getByRole('tab', { name: 'Today' }))
    const url = mockReplace.mock.calls.at(-1)?.[0] as string
    expect(url).not.toContain('tab=')
    expect(url).not.toContain('page=')
  })

  it('does nothing when the selected tab is clicked again', () => {
    window.history.replaceState({}, '', '/app/invigilation?tab=past&page=3')
    view('past', 100)
    fireEvent.click(screen.getByRole('tab', { name: 'Past' }))
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('shows the pagination bar on Past when totalCount exceeds 25', () => {
    view('past', 30)
    expect(screen.getByText('Showing 1–25 of 30 sittings')).toBeInTheDocument()
  })

  it('shows no pagination bar on Past with 25 or fewer sittings', () => {
    view('past', 25)
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument()
  })

  it.each(['today', 'upcoming'])('shows the pagination bar on %s above 25', (scope) => {
    view(scope, 30)
    expect(screen.getByText('Showing 1–25 of 30 sittings')).toBeInTheDocument()
  })

  it('shows no pagination bar on Upcoming with 25 or fewer sittings', () => {
    view('upcoming', 25)
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument()
  })

  it('highlights the effective page on Past', () => {
    view('past', 30, [ROW], 2)
    expect(screen.getByText('Showing 26–30 of 30 sittings')).toBeInTheDocument()
  })

  it('renders the list only in the active scope panel and every aria-controls resolves', () => {
    view('upcoming', 1)
    const panels = screen.getAllByRole('tabpanel')
    expect(panels).toHaveLength(1)
    expect(panels[0]).toContainElement(screen.getByRole('table'))
    const controls = screen
      .getAllByRole('tab')
      .map((t) => t.getAttribute('aria-controls'))
      .filter((id): id is string => id !== null)
    expect(controls).toEqual([panels[0]?.id])
  })
})
