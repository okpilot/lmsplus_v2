import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SittingView } from '../[sittingId]/load-sitting-view'

const mockLiveRefresh = vi.hoisted(() => vi.fn())

vi.mock('./live-refresh', () => ({
  LiveRefresh: (p: { enabled: boolean }) => {
    mockLiveRefresh(p.enabled)
    return null
  },
}))
vi.mock('./live-update-notice', () => ({ LiveUpdateNotice: () => <p>degraded-notice</p> }))
const mockRosterProps = vi.hoisted(() => vi.fn())
const mockViewer = vi.hoisted(() => vi.fn())
const mockSittingId = vi.hoisted(() => vi.fn())
vi.mock('./roster-table', () => ({
  RosterTable: (p: { totalCount: number; admit: unknown; viewer: unknown; sittingId: unknown }) => {
    mockRosterProps(p.admit)
    mockViewer(p.viewer)
    mockSittingId(p.sittingId)
    return <p>roster-{p.totalCount}</p>
  },
}))
vi.mock('./sitting-actions', () => ({
  SittingActions: (p: { sittingId: string }) => <p>actions-{p.sittingId}</p>,
}))
vi.mock('./sitting-counts', () => ({ SittingCounts: () => <p>counts</p> }))

import { SittingBody } from './sitting-body'

const VIEWER = { userId: 'u-1', role: 'instructor' as const }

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

const roster = { rows: [], totalCount: 7 } as unknown as Extract<
  SittingView,
  { degraded: false }
>['roster']

beforeEach(() => vi.resetAllMocks())

describe('SittingBody', () => {
  it.each(['scheduled', 'open'] as const)('shows actions for a %s sitting', (status) => {
    render(
      <SittingBody
        view={{ degraded: false, sitting: detail(status), roster, poll: false, viewer: VIEWER }}
      />,
    )
    expect(screen.getByText('actions-s1')).toBeInTheDocument()
    expect(screen.getByText('counts')).toBeInTheDocument()
    expect(screen.getByText('roster-7')).toBeInTheDocument()
    expect(screen.queryByText('degraded-notice')).not.toBeInTheDocument()
  })

  it('hides actions for a closed sitting', () => {
    render(
      <SittingBody
        view={{ degraded: false, sitting: detail('closed'), roster, poll: false, viewer: VIEWER }}
      />,
    )
    expect(screen.queryByText('actions-s1')).not.toBeInTheDocument()
  })

  it('passes { status, mode } as admit for a loaded view', () => {
    render(
      <SittingBody
        view={{ degraded: false, sitting: detail('open'), roster, poll: false, viewer: VIEWER }}
      />,
    )
    expect(mockRosterProps).toHaveBeenCalledWith({
      status: 'open',
      mode: 'remote',
    })
  })

  it('passes admit null when degraded', () => {
    render(
      <SittingBody
        view={{ degraded: true, sitting: detail('open'), roster, poll: true, viewer: VIEWER }}
      />,
    )
    expect(screen.getByText('roster-7')).toBeInTheDocument()
    expect(mockRosterProps).toHaveBeenCalledWith(null)
    expect(mockRosterProps).not.toHaveBeenCalledWith({ status: 'open', mode: 'remote' })
  })

  it('passes poll to LiveRefresh', () => {
    render(
      <SittingBody
        view={{ degraded: false, sitting: detail('open'), roster, poll: true, viewer: VIEWER }}
      />,
    )
    expect(mockLiveRefresh).toHaveBeenCalledWith(true)
  })

  it('shows the notice, hides actions and keeps polling when degraded', () => {
    render(
      <SittingBody
        view={{ degraded: true, sitting: detail('open'), roster: null, poll: true, viewer: VIEWER }}
      />,
    )
    expect(screen.getByText('degraded-notice')).toBeInTheDocument()
    expect(screen.queryByText('actions-s1')).not.toBeInTheDocument()
    expect(screen.queryByText(/^roster-/)).not.toBeInTheDocument()
    expect(mockLiveRefresh).toHaveBeenCalledWith(true)
  })

  it('renders without sitting, counts or roster when degraded with nothing loaded', () => {
    render(
      <SittingBody
        view={{ degraded: true, sitting: null, roster: null, poll: true, viewer: VIEWER }}
      />,
    )
    expect(screen.getByText('Sitting')).toBeInTheDocument()
    expect(screen.queryByText('counts')).not.toBeInTheDocument()
  })

  it('passes view.viewer to RosterTable (A25)', () => {
    render(
      <SittingBody
        view={{ degraded: false, sitting: detail('open'), roster, poll: false, viewer: VIEWER }}
      />,
    )
    expect(mockViewer).toHaveBeenCalledWith(VIEWER)
  })

  it('passes a null viewer through unchanged (A25)', () => {
    render(
      <SittingBody
        view={{ degraded: false, sitting: detail('open'), roster, poll: false, viewer: null }}
      />,
    )
    expect(mockViewer).toHaveBeenCalledWith(null)
  })

  it('passes the sitting id to RosterTable for the note actions (A25)', () => {
    render(
      <SittingBody
        view={{ degraded: false, sitting: detail('open'), roster, poll: false, viewer: VIEWER }}
      />,
    )
    expect(mockSittingId).toHaveBeenCalledWith('s1')
  })
})
