import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SittingView } from '../[sittingId]/load-sitting-view'

vi.mock('../actions/add-sitting-incident', () => ({ addSittingIncident: vi.fn() }))
vi.mock('./sitting-actions', () => ({
  SittingActions: (p: { sittingId: string }) => <p>actions-{p.sittingId}</p>,
}))

import { SittingPageHeader } from './sitting-page-header'

type Detail = Extract<SittingView, { degraded: false }>['sitting']
const detail = {
  id: 's1',
  scheduledAt: '2026-12-01T09:00:00Z',
  status: 'open',
  mode: 'remote',
  invigilatorName: 'Ann',
  candidates: 3,
  unstartedCodes: 1,
  running: 1,
  finished: 1,
  notDue: false,
} as Detail
const roster = { rows: [], totalCount: 0 } as unknown as Extract<
  SittingView,
  { degraded: false }
>['roster']
const full = (viewer: { userId: string; role: 'admin' | 'instructor' } | null) =>
  ({
    degraded: false,
    sitting: detail,
    roster,
    poll: false,
    birthDates: new Map(),
    viewer,
  }) as SittingView

const topAligned = (el: HTMLElement) => el.closest('.items-start')

describe('SittingPageHeader button alignment', () => {
  it('top-aligns Log incident and the sitting actions in one group', () => {
    render(<SittingPageHeader view={full(null)} />)
    const group = topAligned(screen.getByRole('button', { name: 'Log incident' }))
    expect(group).not.toBeNull()
    expect(group).toContainElement(screen.getByText('actions-s1'))
  })

  it('puts the Manage in sitting admin link on the button line', () => {
    render(<SittingPageHeader view={full({ userId: 'u-1', role: 'admin' })} />)
    const link = screen.getByRole('link', { name: 'Manage in sitting admin' })
    const logIncident = screen.getByRole('button', { name: 'Log incident' })
    const group = topAligned(logIncident)
    expect(group).not.toBeNull()
    expect(group).toContainElement(link)
    expect(
      link.compareDocumentPosition(logIncident) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(link).toHaveClass('h-(--control-h)')
  })

  it('renders no top-aligned actions box in a degraded view without the admin link', () => {
    const { container, rerender } = render(<SittingPageHeader view={full(null)} />)
    expect(container.querySelector('.items-start')).not.toBeNull()
    rerender(
      <SittingPageHeader
        view={{
          degraded: true,
          sitting: detail,
          roster: null,
          poll: true,
          birthDates: new Map(),
          viewer: null,
        }}
      />,
    )
    expect(container.querySelector('.items-start')).toBeNull()
  })
})
