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
const mockDates = vi.hoisted(() => vi.fn())
vi.mock('./roster-table', () => ({
  RosterTable: (p: {
    totalCount: number
    admit: unknown
    viewer: unknown
    sittingId: unknown
    birthDates: unknown
  }) => {
    mockDates(p.birthDates)
    mockRosterProps(p.admit)
    mockViewer(p.viewer)
    mockSittingId(p.sittingId)
    return <p>roster-{p.totalCount}</p>
  },
}))
vi.mock('../actions/add-sitting-incident', () => ({ addSittingIncident: vi.fn() }))
vi.mock('../actions/edit-sitting-incident', () => ({ editSittingIncident: vi.fn() }))
vi.mock('../actions/delete-sitting-incident', () => ({ deleteSittingIncident: vi.fn() }))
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
        view={{
          degraded: false,
          sitting: detail(status),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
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
        view={{
          degraded: false,
          sitting: detail('closed'),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
      />,
    )
    expect(screen.queryByText('actions-s1')).not.toBeInTheDocument()
  })

  it('passes { status, mode } as admit for a loaded view', () => {
    render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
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
        view={{
          degraded: true,
          sitting: detail('open'),
          roster,
          poll: true,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
      />,
    )
    expect(screen.getByText('roster-7')).toBeInTheDocument()
    expect(mockRosterProps).toHaveBeenCalledWith(null)
    expect(mockRosterProps).not.toHaveBeenCalledWith({ status: 'open', mode: 'remote' })
  })

  it('passes poll to LiveRefresh', () => {
    render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: true,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
      />,
    )
    expect(mockLiveRefresh).toHaveBeenCalledWith(true)
  })

  it('shows the notice, hides actions and keeps polling when degraded', () => {
    render(
      <SittingBody
        view={{
          degraded: true,
          sitting: detail('open'),
          roster: null,
          poll: true,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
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
        view={{
          degraded: true,
          sitting: null,
          roster: null,
          poll: true,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
      />,
    )
    expect(screen.getByText('Sitting')).toBeInTheDocument()
    expect(screen.queryByText('counts')).not.toBeInTheDocument()
  })

  it('passes view.viewer to RosterTable (A25)', () => {
    render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
      />,
    )
    expect(mockViewer).toHaveBeenCalledWith(VIEWER)
  })

  it('passes a null viewer through unchanged (A25)', () => {
    render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          viewer: null,
          birthDates: new Map(),
        }}
      />,
    )
    expect(mockViewer).toHaveBeenCalledWith(null)
  })

  it('passes the sitting id to RosterTable for the note actions (A25)', () => {
    render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
      />,
    )
    expect(mockSittingId).toHaveBeenCalledWith('s1')
  })
})

describe('SittingBody incident log (B11)', () => {
  const incident = (id: string, text: string) => ({
    id,
    category: 'disturbance' as const,
    text,
    authorId: 'u-1',
    authorName: 'Ann Instructor',
    createdAt: '2026-11-20T09:41:07Z',
    editedAt: null,
    editedByName: null,
  })
  const incidents = {
    rows: [incident('i-1', 'Noise in corridor'), incident('i-2', 'Fire alarm test')],
    totalCount: 2,
  }

  const own = { rows: [incident('i-1', 'Noise in corridor')], totalCount: 1 }

  it('shows own incident controls when not degraded', () => {
    render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
          incidents: own,
        }}
      />,
    )
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('hides own incident controls when degraded', () => {
    render(
      <SittingBody
        view={{
          degraded: true,
          sitting: detail('open'),
          roster,
          poll: true,
          viewer: VIEWER,
          birthDates: new Map(),
          incidents: own,
        }}
      />,
    )
    expect(screen.getByText('Noise in corridor')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('renders the incident log from view.incidents', () => {
    render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
          incidents,
        }}
      />,
    )
    expect(screen.getByText('Incident log (2)')).toBeInTheDocument()
    expect(screen.getByText('Noise in corridor')).toBeInTheDocument()
    expect(screen.getByText('Fire alarm test')).toBeInTheDocument()
  })

  it('shows the load-failure text when incidents is null', () => {
    render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
          incidents: null,
        }}
      />,
    )
    expect(screen.getByText('Incident log could not be loaded.')).toBeInTheDocument()
    expect(screen.getByText('roster-7')).toBeInTheDocument()
  })

  it('shows Log incident for an open sitting and none when degraded', () => {
    const { unmount } = render(
      <SittingBody
        view={{
          degraded: false,
          sitting: detail('open'),
          roster,
          poll: false,
          viewer: VIEWER,
          birthDates: new Map(),
          incidents,
        }}
      />,
    )
    expect(screen.getByRole('button', { name: 'Log incident' })).toBeInTheDocument()
    unmount()
    render(
      <SittingBody
        view={{
          degraded: true,
          sitting: detail('open'),
          roster: null,
          poll: true,
          viewer: VIEWER,
          birthDates: new Map(),
          incidents,
        }}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Log incident' })).not.toBeInTheDocument()
  })

  it('renders no incident log when there is no sitting', () => {
    render(
      <SittingBody
        view={{
          degraded: true,
          sitting: null,
          roster: null,
          poll: true,
          viewer: VIEWER,
          birthDates: new Map(),
        }}
      />,
    )
    expect(screen.queryByText(/Incident log/)).not.toBeInTheDocument()
  })
})

describe('SittingBody dates of birth', () => {
  const MESSAGE = 'The dates of birth did not load. Reload the page to check an identity.'
  const body = (birthDates: Map<string, string | null> | null) => (
    <SittingBody
      view={{
        degraded: false,
        sitting: detail('open'),
        roster,
        poll: false,
        viewer: VIEWER,
        birthDates,
      }}
    />
  )

  it('says once, above the list, that the dates of birth did not load', () => {
    render(body(null))

    const messages = screen.getAllByText(MESSAGE)
    expect(messages).toHaveLength(1)
    expect(
      (messages[0] as HTMLElement).compareDocumentPosition(screen.getByText('roster-7')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.queryByText('degraded-notice')).not.toBeInTheDocument()
    expect(mockDates).toHaveBeenCalledWith(null)
  })

  it('gives the list the loaded dates of birth and shows no message', () => {
    const dates = new Map([['u-9', 'Date of birth: 04 May 1990']])

    render(body(dates))

    expect(mockDates).toHaveBeenCalledWith(dates)
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument()
  })
})
