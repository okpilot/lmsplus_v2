import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ add: vi.fn(), edit: vi.fn(), del: vi.fn() }))
vi.mock('../actions/add-sitting-incident', () => ({ addSittingIncident: m.add }))
vi.mock('../actions/edit-sitting-incident', () => ({ editSittingIncident: m.edit }))
vi.mock('../actions/delete-sitting-incident', () => ({ deleteSittingIncident: m.del }))

import { IncidentLog } from './incident-log'

type Props = Parameters<typeof IncidentLog>[0]
type Incidents = NonNullable<Props['incidents']>
type Row = Incidents['rows'][number]

const INSTRUCTOR = { userId: 'u-1', role: 'instructor' as const }
const ADMIN = { userId: 'u-9', role: 'admin' as const }

const incident = (over: Partial<Row> = {}): Row => ({
  id: 'i-1',
  category: 'disturbance',
  text: 'Noise in corridor',
  authorId: 'u-1',
  authorName: 'Ann Instructor',
  createdAt: '2026-11-20T09:41:07Z',
  editedAt: null,
  editedByName: null,
  ...over,
})

function renderLog(over: Partial<Props> = {}) {
  const rows = over.incidents?.rows ?? [incident()]
  return render(
    <IncidentLog
      incidents={{ rows, totalCount: rows.length }}
      viewer={INSTRUCTOR}
      sittingId="sit-1"
      status="open"
      {...over}
    />,
  )
}

beforeEach(() => vi.resetAllMocks())

describe('IncidentLog list (B10)', () => {
  it('shows the heading with the total count', () => {
    renderLog({ incidents: { rows: [incident()], totalCount: 7 } })
    expect(screen.getByText('Incident log (7)')).toBeInTheDocument()
  })

  it('renders one item per row in the order given', () => {
    renderLog({
      incidents: {
        rows: [
          incident({ id: 'i-2', text: 'Newest incident' }),
          incident({ id: 'i-1', text: 'Oldest incident' }),
        ],
        totalCount: 2,
      },
    })
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('Newest incident')
    expect(items[1]).toHaveTextContent('Oldest incident')
  })

  it('shows UTC time, category label, text and "Logged by <name>"', () => {
    renderLog({
      incidents: {
        rows: [incident({ category: 'suspected_misconduct', authorName: 'Bob Admin' })],
        totalCount: 1,
      },
    })
    const item = screen.getByRole('listitem')
    expect(item).toHaveTextContent('09:41:07')
    expect(item).toHaveTextContent('UTC')
    expect(item).toHaveTextContent('Suspected misconduct')
    expect(item).toHaveTextContent('Noise in corridor')
    expect(item).toHaveTextContent('Logged by Bob Admin')
  })

  it('shows "Showing 50 of M" only when M exceeds 50', () => {
    const rows = Array.from({ length: 50 }, (_, i) => incident({ id: `i-${i}`, text: `t${i}` }))
    const { unmount } = renderLog({ incidents: { rows, totalCount: 75 } })
    expect(screen.getByText('Showing 50 of 75')).toBeInTheDocument()
    unmount()
    renderLog({ incidents: { rows, totalCount: 50 } })
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument()
  })

  it('shows "No incidents logged." under "Incident log (0)" when empty', () => {
    renderLog({ incidents: { rows: [], totalCount: 0 } })
    expect(screen.getByText('Incident log (0)')).toBeInTheDocument()
    expect(screen.getByText('No incidents logged.')).toBeInTheDocument()
  })

  it('shows a muted load-failure message when incidents is null', () => {
    renderLog({ incidents: null })
    expect(screen.getByText('Incident log could not be loaded.')).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('uses one list: stacked below lg, a grid from lg', () => {
    renderLog()
    expect(screen.getAllByRole('list')).toHaveLength(1)
    expect(screen.getByRole('listitem').className).toContain('lg:grid')
  })

  it('wraps long and multi-line text', () => {
    renderLog({ incidents: { rows: [incident({ text: 'x'.repeat(1000) })], totalCount: 1 } })
    const text = screen.getByText('x'.repeat(1000))
    expect(text.className).toContain('whitespace-pre-wrap')
    expect(text.className).toMatch(/break-words|wrap-anywhere/)
  })
})

describe('IncidentLog controls (B24)', () => {
  const two = {
    rows: [
      incident({ id: 'i-own', text: 'Mine', authorId: 'u-1' }),
      incident({ id: 'i-other', text: 'Theirs', authorId: 'u-9', authorName: 'Bob Admin' }),
    ],
    totalCount: 2,
  }
  const item = (text: string) => screen.getByText(text).closest('li') as HTMLElement

  it('gives an instructor Edit and Delete on their own incident only', () => {
    renderLog({ incidents: two, viewer: INSTRUCTOR })
    expect(within(item('Mine')).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(within(item('Mine')).getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(within(item('Theirs')).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(within(item('Theirs')).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('gives an admin Edit and Delete on every incident', () => {
    renderLog({ incidents: two, viewer: { ...ADMIN, userId: 'u-5' } })
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(2)
  })

  it.each(['scheduled', 'cancelled'] as const)('gives no controls on a %s sitting', (status) => {
    renderLog({ incidents: two, viewer: ADMIN, status })
    expect(screen.getByText('Mine')).toBeInTheDocument()
    expect(screen.getByText('Theirs')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('gives no controls when the viewer is null', () => {
    renderLog({ incidents: two, viewer: null })
    expect(screen.getByText('Mine')).toBeInTheDocument()
    expect(screen.getByText('Theirs')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('keeps controls on a closed sitting', () => {
    renderLog({ incidents: two, viewer: ADMIN, status: 'closed' })
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(2)
  })

  it('shows "Edited HH:MM:SS UTC by <name>" only for an edited incident', () => {
    renderLog({
      incidents: {
        rows: [
          incident({
            id: 'i-e',
            text: 'Edited one',
            editedAt: '2026-11-20T10:02:03Z',
            editedByName: 'Bob Admin',
          }),
          incident({ id: 'i-n', text: 'Plain one' }),
        ],
        totalCount: 2,
      },
    })
    expect(item('Edited one')).toHaveTextContent('Edited 10:02:03 UTC by Bob Admin')
    expect(item('Plain one')).not.toHaveTextContent('Edited')
  })

  it('keeps an open edit draft across a live refresh and prefills the new server text after close', async () => {
    const user = userEvent.setup()
    const rows = (text: string) => ({ rows: [incident({ text })], totalCount: 1 })
    const view = (text: string) => (
      <IncidentLog incidents={rows(text)} viewer={INSTRUCTOR} sittingId="sit-1" status="open" />
    )
    const { rerender } = render(view('Original'))
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('textbox'), ' draft')
    rerender(view('Changed by someone else'))
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('Original draft')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    rerender(view('Changed by someone else'))
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    expect(within(await screen.findByRole('dialog')).getByRole('textbox')).toHaveValue(
      'Changed by someone else',
    )
  })
})
