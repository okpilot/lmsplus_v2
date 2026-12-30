import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: () => <span data-testid="timer" />,
}))
const m = vi.hoisted(() => ({ add: vi.fn(), edit: vi.fn(), del: vi.fn(), admit: vi.fn() }))
vi.mock('../actions/admit-entry', () => ({ admitEntry: m.admit }))
vi.mock('../actions/add-attempt-note', () => ({ addAttemptNote: m.add }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: m.edit }))
vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: m.del }))

import { startServerClock } from '@/lib/server-clock.testkit'
import { rosterRow } from '../_test/roster-row-fixture'
import type { RosterRow } from '../queries'
import { RosterTable } from './roster-table'

const SITTING = 'sit-1'
const _URL_BASE = '/api/invigilation/attempt-notes?sessionId='

function row(over: Partial<RosterRow> = {}): RosterRow {
  return rosterRow({
    entryId: 'e-1',
    name: 'Run Candidate',
    subjectShort: 'MET',
    status: 'running',
    sessionId: 's-1',
    startedAtMs: null,
    totalQuestions: 40,
    answeredCount: 12,
    timeLimitSeconds: null,
    lastActivity: null,
    score: null,
    passed: null,
    admittedAt: null,
    noteCount: 1,
    endReason: null,
    endActor: null,
    ...over,
  })
}

type Admit = Parameters<typeof RosterTable>[0]['admit']
type Viewer = { userId: string; role: 'admin' | 'instructor' } | null
const OPEN: Admit = { status: 'open', mode: 'in_person' }
const INSTRUCTOR: Viewer = { userId: 'u-1', role: 'instructor' }
const _ADMIN: Viewer = { userId: 'u-9', role: 'admin' }

function renderTable(
  rows: RosterRow[] = [row()],
  admit: Admit = OPEN,
  viewer: Viewer = INSTRUCTOR,
) {
  const el = (r: RosterRow[], a: Admit, v: Viewer) => (
    <RosterTable
      rows={r}
      totalCount={r.length}
      birthDates={null}
      admit={a}
      viewer={v}
      sittingId={SITTING}
    />
  )
  const utils = render(el(rows, admit, viewer))
  return {
    ...utils,
    rerenderWith: (r: RosterRow[], a: Admit = admit, v: Viewer = viewer) =>
      utils.rerender(el(r, a, v)),
  }
}

type NoteJson = {
  id: string
  text: string
  authorId: string
  authorName: string
  createdAt: string
  editedAt: string | null
  editedByName: string | null
}
const note = (over: Partial<NoteJson> = {}): NoteJson => ({
  id: 'n-1',
  text: 'Looked at a phone',
  authorId: 'u-1',
  authorName: 'Ann Instructor',
  createdAt: '2026-11-20T09:41:07Z',
  editedAt: null,
  editedByName: null,
  ...over,
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const notesBody = (notes: NoteJson[], totalCount = notes.length) => json({ notes, totalCount })

const fetchMock = vi.fn()
beforeEach(async () => {
  vi.resetAllMocks()
  await startServerClock(fetchMock)
  fetchMock.mockResolvedValue(notesBody([note()]))
})
afterEach(() => vi.unstubAllGlobals())

const expand = (user: ReturnType<typeof userEvent.setup>, name = 'Run Candidate') =>
  user.click(screen.getByRole('button', { name: new RegExp(`details for ${name}`, 'i') }))

async function open(notes: NoteJson[], totalCount = notes.length, noteCount = totalCount) {
  fetchMock.mockResolvedValue(notesBody(notes, totalCount))
  const user = userEvent.setup()
  renderTable([row({ noteCount })])
  await expand(user)
  return user
}

describe('AttemptNotes states (A14)', () => {
  it('shows "No notes." without fetching when noteCount is 0', async () => {
    const user = userEvent.setup()
    renderTable([row({ noteCount: 0 })])
    await expand(user)
    expect(screen.getByText('No notes.')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows "Loading notes…" in a polite live region while loading', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup()
    renderTable([row({ noteCount: 1 })])
    await expand(user)
    const loading = await screen.findByText('Loading notes…')
    expect(loading.closest('[aria-live="polite"]') ?? loading).toHaveAttribute(
      'aria-live',
      'polite',
    )
  })

  it('lists notes oldest first with "HH:MM:SS UTC · author" and wrapping text', async () => {
    await open(
      [
        note({ id: 'n-1', text: 'First note', createdAt: '2026-11-20T09:41:07Z' }),
        note({
          id: 'n-2',
          text: 'Second note',
          authorName: 'Bob Admin',
          createdAt: '2026-11-20T10:02:03Z',
        }),
      ],
      2,
    )
    const items = await screen.findAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('09:41:07 UTC · Ann Instructor')
    expect(items[0]).toHaveTextContent('First note')
    expect(items[1]).toHaveTextContent('10:02:03 UTC · Bob Admin')
    const text = screen.getByText('First note')
    expect(text.className).toContain('whitespace-pre-wrap')
    expect(text.className).toContain('wrap-anywhere')
  })

  it('shows "No notes." when the load returns none', async () => {
    await open([], 0, 1)
    expect(await screen.findByText('No notes.')).toBeInTheDocument()
  })

  it('shows "Could not load notes." with Retry on a 500, and Retry refetches', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'server_error' }, 500))
    const user = userEvent.setup()
    renderTable([row({ noteCount: 1 })])
    await expand(user)
    expect(await screen.findByText('Could not load notes.')).toBeInTheDocument()
    fetchMock.mockResolvedValueOnce(notesBody([note()]))
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Looked at a phone')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shows the reload message without Retry on a 404', async () => {
    fetchMock.mockResolvedValue(json({ error: 'not_found' }, 404))
    const user = userEvent.setup()
    renderTable([row({ noteCount: 1 })])
    await expand(user)
    expect(
      await screen.findByText('This attempt is no longer in your sitting. Reload the page.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('shows "Showing N of M" when the total exceeds the list', async () => {
    await open([note()], 3, 3)
    expect(await screen.findByText('Showing 1 of 3')).toBeInTheDocument()
  })

  it('shows no "Showing" caption when the list is complete', async () => {
    await open([note()], 1, 1)
    await screen.findByText('Looked at a phone')
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument()
  })

  it('shows "Notes changed." and Refresh when the loaded total differs from noteCount', async () => {
    const user = await open([note()], 1, 4)
    expect(await screen.findByText('Notes changed.')).toBeInTheDocument()
    fetchMock.mockResolvedValueOnce(notesBody([note()], 4))
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('shows no stale marker when the totals match', async () => {
    await open([note()], 1, 1)
    await screen.findByText('Looked at a phone')
    expect(screen.queryByText('Notes changed.')).not.toBeInTheDocument()
  })
})

describe('AttemptNotes item controls and caption (A22)', () => {
  it('shows Edit and Delete beside the caption only when the viewer may modify', async () => {
    await open([note()])
    const item = (await screen.findAllByRole('listitem'))[0] as HTMLElement
    expect(within(item).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(within(item).getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('shows no controls on another author note for an instructor', async () => {
    await open([note({ authorId: 'u-77', authorName: 'Other' })])
    await screen.findByText('Looked at a phone')
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('shows "Edited HH:MM:SS UTC by <name>" iff editedAt is set', async () => {
    await open(
      [
        note({ id: 'n-1', text: 'Plain' }),
        note({
          id: 'n-2',
          text: 'Changed',
          editedAt: '2026-11-20T09:50:00Z',
          editedByName: 'Bob Admin',
        }),
      ],
      2,
    )
    await screen.findByText('Changed')
    expect(screen.getAllByText(/^Edited /)).toHaveLength(1)
    expect(screen.getByText('Edited 09:50:00 UTC by Bob Admin')).toBeInTheDocument()
  })
})
