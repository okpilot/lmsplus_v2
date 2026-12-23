import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SittingView } from '../[sittingId]/load-sitting-view'

vi.mock('../actions/add-sitting-incident', () => ({ addSittingIncident: vi.fn() }))
vi.mock('./sitting-actions', () => ({
  SittingActions: (p: {
    sittingId: string
    started: number
    notStarted: number
    running: number
  }) => (
    <p data-started={p.started} data-not-started={p.notStarted} data-running={p.running}>
      actions-{p.sittingId}
    </p>
  ),
}))

import { SittingPageHeader } from './sitting-page-header'

type Detail = Extract<SittingView, { degraded: false }>['sitting']

function detail(status: Detail['status']): Detail {
  return {
    id: 's1',
    scheduledAt: '2026-12-01T09:00:00Z',
    status,
    mode: 'remote',
    invigilatorName: 'Ann',
    candidates: 3,
    unstartedCodes: 1,
    running: 1,
    finished: 1,
    notDue: false,
  } as Detail
}

const roster = { rows: [], totalCount: 0 } as unknown as Extract<
  SittingView,
  { degraded: false }
>['roster']

describe('SittingPageHeader', () => {
  it('shows the description and actions for an open sitting', () => {
    render(
      <SittingPageHeader
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          birthDates: new Map(),
        }}
      />,
    )
    expect(screen.getByText(/Invigilator Ann/)).toBeInTheDocument()
    expect(screen.getByText('actions-s1')).toBeInTheDocument()
  })

  it('shows no actions for a closed sitting', () => {
    render(
      <SittingPageHeader
        view={{
          degraded: false,
          sitting: detail('closed'),
          roster,
          poll: false,
          birthDates: new Map(),
        }}
      />,
    )
    expect(screen.queryByText('actions-s1')).not.toBeInTheDocument()
  })

  it('shows the fallback title and no actions when degraded without a sitting', () => {
    render(
      <SittingPageHeader
        view={{ degraded: true, sitting: null, roster: null, poll: true, birthDates: new Map() }}
      />,
    )
    expect(screen.getByText('Sitting')).toBeInTheDocument()
    expect(screen.queryByText(/actions-/)).not.toBeInTheDocument()
  })
})

describe('SittingPageHeader start counts', () => {
  const withRows = (...statuses: string[]) =>
    ({
      degraded: false,
      sitting: detail('open'),
      roster: { rows: statuses.map((status) => ({ status })), totalCount: statuses.length },
      poll: false,
      birthDates: new Map(),
    }) as unknown as SittingView

  it('passes the started and not-started counts of the roster rows', () => {
    render(<SittingPageHeader view={withRows('voided_attempt', 'no_code', 'expired', 'voided')} />)
    const actions = screen.getByText('actions-s1')
    expect(actions).toHaveAttribute('data-started', '1')
    expect(actions).toHaveAttribute('data-not-started', '3')
  })

  it('passes 1 running for count 0 and one running roster row', () => {
    const v = withRows('running') as unknown as { sitting: { running: number } }
    v.sitting = { ...v.sitting, running: 0 }
    render(<SittingPageHeader view={v as never} />)
    expect(screen.getByText('actions-s1')).toHaveAttribute('data-running', '1')
  })

  it('passes the sitting count when the roster has no running row', () => {
    const v = withRows('finished') as unknown as { sitting: { running: number } }
    v.sitting = { ...v.sitting, running: 2 }
    render(<SittingPageHeader view={v as never} />)
    expect(screen.getByText('actions-s1')).toHaveAttribute('data-running', '2')
  })

  it('passes 0 and 0 for an empty roster', () => {
    render(<SittingPageHeader view={withRows()} />)
    const actions = screen.getByText('actions-s1')
    expect(actions).toHaveAttribute('data-started', '0')
    expect(actions).toHaveAttribute('data-not-started', '0')
  })
})

describe('SittingPageHeader Log incident (B9)', () => {
  const view = (status: Detail['status']) =>
    ({
      degraded: false,
      sitting: detail(status),
      roster,
      poll: false,
      birthDates: new Map(),
      viewer: null,
    }) as const

  it.each(['open', 'closed'] as const)('shows Log incident for a %s sitting', (status) => {
    render(<SittingPageHeader view={view(status)} />)
    expect(screen.getByRole('button', { name: 'Log incident' })).toBeInTheDocument()
  })

  it('hides Log incident for a scheduled sitting', () => {
    render(<SittingPageHeader view={view('scheduled')} />)
    expect(screen.queryByRole('button', { name: 'Log incident' })).not.toBeInTheDocument()
  })

  it('hides Log incident when degraded, even with a loaded open sitting', () => {
    render(
      <SittingPageHeader
        view={{
          degraded: true,
          sitting: detail('open'),
          roster: null,
          poll: true,
          birthDates: new Map(),
          viewer: null,
        }}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Log incident' })).not.toBeInTheDocument()
  })

  it('keeps the Start/Close actions beside Log incident on an open sitting', () => {
    render(<SittingPageHeader view={view('open')} />)
    expect(screen.getByText('actions-s1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Log incident' })).toBeInTheDocument()
  })

  it('puts Log incident left of the sitting actions', () => {
    render(<SittingPageHeader view={view('open')} />)
    const log = screen.getByRole('button', { name: 'Log incident' })
    const actions = screen.getByText('actions-s1')
    expect(log.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('SittingPageHeader Manage in sitting admin (#1916)', () => {
  const as = (role: 'admin' | 'instructor') => ({ userId: 'u-1', role })
  const view = (role: 'admin' | 'instructor' | null, status: Detail['status'] = 'open') =>
    ({
      degraded: false,
      sitting: detail(status),
      roster,
      poll: false,
      birthDates: new Map(),
      viewer: role ? as(role) : null,
    }) as const

  it('links an admin to the sitting admin page', () => {
    render(<SittingPageHeader view={view('admin')} />)
    expect(screen.getByRole('link', { name: 'Manage in sitting admin' })).toHaveAttribute(
      'href',
      '/app/admin/internal-exams/sittings/s1',
    )
  })

  it('shows the link for an admin on a closed sitting', () => {
    render(<SittingPageHeader view={view('admin', 'closed')} />)
    expect(screen.getByRole('link', { name: 'Manage in sitting admin' })).toBeInTheDocument()
  })

  it('hides the link from an instructor', () => {
    render(<SittingPageHeader view={view('instructor')} />)
    expect(screen.queryByRole('link', { name: 'Manage in sitting admin' })).not.toBeInTheDocument()
  })

  it('hides the link when there is no viewer', () => {
    render(<SittingPageHeader view={view(null)} />)
    expect(screen.queryByRole('link', { name: 'Manage in sitting admin' })).not.toBeInTheDocument()
  })

  it('shows the link alone in the degraded view for an admin', () => {
    render(
      <SittingPageHeader
        view={{
          degraded: true,
          sitting: detail('open'),
          roster: null,
          poll: true,
          birthDates: new Map(),
          viewer: as('admin'),
        }}
      />,
    )
    expect(screen.getByRole('link', { name: 'Manage in sitting admin' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Log incident' })).not.toBeInTheDocument()
    expect(screen.queryByText('actions-s1')).not.toBeInTheDocument()
  })
})
