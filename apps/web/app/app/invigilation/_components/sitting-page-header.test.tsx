import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SittingView } from '../[sittingId]/load-sitting-view'

vi.mock('./sitting-actions', () => ({
  SittingActions: (p: { sittingId: string }) => <p>actions-{p.sittingId}</p>,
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
        view={{ degraded: false, sitting: detail('open'), roster, poll: false }}
      />,
    )
    expect(screen.getByText(/Invigilator Ann/)).toBeInTheDocument()
    expect(screen.getByText('actions-s1')).toBeInTheDocument()
  })

  it('shows no actions for a closed sitting', () => {
    render(
      <SittingPageHeader
        view={{ degraded: false, sitting: detail('closed'), roster, poll: false }}
      />,
    )
    expect(screen.queryByText('actions-s1')).not.toBeInTheDocument()
  })

  it('shows the fallback title and no actions when degraded without a sitting', () => {
    render(<SittingPageHeader view={{ degraded: true, sitting: null, roster: null, poll: true }} />)
    expect(screen.getByText('Sitting')).toBeInTheDocument()
    expect(screen.queryByText(/actions-/)).not.toBeInTheDocument()
  })
})
