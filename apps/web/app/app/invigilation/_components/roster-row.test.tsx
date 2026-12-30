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
const URL_BASE = '/api/invigilation/attempt-notes?sessionId='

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
const ADMIN: Viewer = { userId: 'u-9', role: 'admin' }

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

describe('candidate cell notes suffix (A10)', () => {
  it('shows " · Notes (n)" after the subject iff noteCount > 0', () => {
    renderTable([
      row({ noteCount: 3 }),
      row({ entryId: 'e-2', name: 'Zero Candidate', noteCount: 0 }),
    ])
    const tr = (n: string) => screen.getByText(n).closest('tr') as HTMLElement
    expect(tr('Run Candidate')).toHaveTextContent('Notes (3)')
    expect(tr('Run Candidate').textContent).toContain(' · Notes (3)')
    expect(tr('Zero Candidate')).not.toHaveTextContent('Notes (')
  })

  it('renders the suffix as a caption span', () => {
    renderTable([row({ noteCount: 2 })])
    const span = screen.getByText(/Notes \(2\)/)
    expect(span.className).toContain('text-caption')
    expect(span.className).toContain('text-muted-foreground')
  })
})

describe('notes load on expand (A16)', () => {
  it('fetches once on expand when noteCount > 0, never on mount', async () => {
    const user = userEvent.setup()
    renderTable([row({ noteCount: 1 })])
    expect(fetchMock).not.toHaveBeenCalled()
    await expand(user)
    await screen.findByText('Looked at a phone')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${URL_BASE}s-1`)
  })

  it('does not fetch on expand when noteCount is 0 and shows "No notes."', async () => {
    const user = userEvent.setup()
    renderTable([row({ noteCount: 0 })])
    await expand(user)
    expect(await screen.findByText('No notes.')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not fetch on a re-render while collapsed', async () => {
    const { rerenderWith } = renderTable([row({ noteCount: 1 })])
    rerenderWith([row({ noteCount: 2 })])
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

async function addNoteViaMenu(user: ReturnType<typeof userEvent.setup>, text = 'new note') {
  await user.click(screen.getByRole('button', { name: 'Actions for Run Candidate' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Add note' }))
  const dialog = await screen.findByRole('dialog')
  await user.type(within(dialog).getByRole('textbox'), text)
  await user.click(within(dialog).getByRole('button', { name: 'Add note' }))
}

describe('reload after a successful write (A16, A25)', () => {
  it('reloads the open panel after add and keeps the row open', async () => {
    const user = userEvent.setup()
    m.add.mockResolvedValue({ success: true })
    renderTable([row({ noteCount: 1 })])
    await expand(user)
    await screen.findByText('Looked at a phone')
    await addNoteViaMenu(user)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(
      screen.getByRole('button', { name: /Hide details for Run Candidate/i }),
    ).toBeInTheDocument()
  })

  it('does not fetch after add while collapsed, and loads fresh on the next expand', async () => {
    const user = userEvent.setup()
    m.add.mockResolvedValue({ success: true })
    renderTable([row({ noteCount: 1 })])
    await addNoteViaMenu(user)
    await waitFor(() => expect(m.add).toHaveBeenCalledTimes(1))
    expect(fetchMock).not.toHaveBeenCalled()
    await expand(user)
    await screen.findByText('Looked at a phone')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reloads the open panel after a successful edit and keeps the row open', async () => {
    const user = userEvent.setup()
    m.edit.mockResolvedValue({ success: true })
    renderTable([row({ noteCount: 1 })])
    await expand(user)
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('textbox'), ' more')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(
      screen.getByRole('button', { name: /Hide details for Run Candidate/i }),
    ).toBeInTheDocument()
  })

  it('reloads the open panel after a successful delete', async () => {
    const user = userEvent.setup()
    m.del.mockResolvedValue({ success: true })
    renderTable([row({ noteCount: 1 })])
    await expand(user)
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete note' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(m.del).toHaveBeenCalledWith({ noteId: 'n-1', sittingId: SITTING })
  })
})

describe('viewer threading (A25)', () => {
  const two = [
    note(),
    note({ id: 'n-2', text: 'Admin wrote this', authorId: 'u-9', authorName: 'Ada Admin' }),
  ]

  async function load(viewer: Viewer, admit: Admit = OPEN) {
    fetchMock.mockResolvedValue(notesBody(two))
    const user = userEvent.setup()
    renderTable([row({ noteCount: 2 })], admit, viewer)
    await expand(user)
    await screen.findByText('Admin wrote this')
  }
  const count = (name: string) => screen.queryAllByRole('button', { name }).length

  it('gives an instructor controls on their own note only', async () => {
    await load(INSTRUCTOR)
    expect(count('Edit')).toBe(1)
    expect(count('Delete')).toBe(1)
  })

  it('gives an admin controls on every note', async () => {
    await load(ADMIN)
    expect(count('Edit')).toBe(2)
    expect(count('Delete')).toBe(2)
  })

  it.each([
    ['viewer null', null, OPEN],
    ['admit null (degraded)', INSTRUCTOR, null],
    ['scheduled sitting', INSTRUCTOR, { status: 'scheduled', mode: 'in_person' } as Admit],
  ])('shows no controls for %s', async (_n, viewer, admit) => {
    await load(viewer as Viewer, admit as Admit)
    expect(count('Edit')).toBe(0)
    expect(count('Delete')).toBe(0)
  })

  it('shows controls on a closed sitting', async () => {
    await load(INSTRUCTOR, { status: 'closed', mode: 'in_person' })
    expect(count('Edit')).toBe(1)
  })
})

describe('report link accessible name (#1924)', () => {
  it('names the subject and the candidate', async () => {
    fetchMock.mockResolvedValue(notesBody([note()]))
    const user = userEvent.setup()
    renderTable([row({ status: 'finished', endedAt: '2026-12-03T10:00:00Z' })])
    await expand(user)
    expect(screen.getByRole('link', { name: 'View report for MET, Run Candidate' })).toBeTruthy()
  })
})
