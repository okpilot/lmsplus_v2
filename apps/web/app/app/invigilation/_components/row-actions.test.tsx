import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: () => <span data-testid="timer" />,
}))
const m = vi.hoisted(() => ({
  add: vi.fn(),
  edit: vi.fn(),
  del: vi.fn(),
  admit: vi.fn(),
  end: vi.fn(),
}))
vi.mock('../actions/end-attempt', () => ({ endAttempt: m.end }))
vi.mock('../actions/admit-entry', () => ({ admitEntry: m.admit }))
vi.mock('../actions/add-attempt-note', () => ({ addAttemptNote: m.add }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: m.edit }))
vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: m.del }))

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
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockResolvedValue(notesBody([note()]))
})
afterEach(() => vi.unstubAllGlobals())

const _expand = (user: ReturnType<typeof userEvent.setup>, name = 'Run Candidate') =>
  user.click(screen.getByRole('button', { name: new RegExp(`details for ${name}`, 'i') }))

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Actions for Run Candidate' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Add note' }))
  return screen.findByRole('dialog')
}

describe('RowActions Add note (A12)', () => {
  it('opens a dialog titled "Add note" naming the candidate and subject', async () => {
    const user = userEvent.setup()
    renderTable()
    const dialog = await openDialog(user)
    expect(
      within(dialog).getByText('Add note', { selector: '[data-slot="dialog-title"], h2' }),
    ).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Run Candidate')
    expect(dialog).toHaveTextContent('Visible to staff only; not shown to the candidate.')
  })

  it('disables submit until the text has non-blank content', async () => {
    const user = userEvent.setup()
    renderTable()
    const dialog = await openDialog(user)
    const submit = within(dialog).getByRole('button', { name: 'Add note' })
    expect(submit).toBeDisabled()
    await user.type(within(dialog).getByRole('textbox'), '   ')
    expect(submit).toBeDisabled()
    await user.type(within(dialog).getByRole('textbox'), 'x')
    expect(submit).toBeEnabled()
  })

  it('closes the dialog and writes nothing when the row swaps to another session', async () => {
    const user = userEvent.setup()
    const t = renderTable()
    await openDialog(user)
    t.rerenderWith([row({ sessionId: 's-2' })])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(m.add).not.toHaveBeenCalled()
  })

  it('calls addAttemptNote once with { sessionId, sittingId, text } and closes on success', async () => {
    const user = userEvent.setup()
    m.add.mockResolvedValue({ success: true })
    renderTable()
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByRole('textbox'), 'saw a phone')
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(m.add).toHaveBeenCalledTimes(1)
    expect(m.add).toHaveBeenCalledWith({
      sessionId: 's-1',
      sittingId: SITTING,
      text: 'saw a phone',
    })
  })

  it('disables Cancel and submit while pending', async () => {
    const user = userEvent.setup()
    m.add.mockReturnValue(new Promise(() => {}))
    renderTable()
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByRole('textbox'), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }))
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled(),
    )
    expect(within(dialog).getByRole('button', { name: /Add note/ })).toBeDisabled()
  })

  it('shows the failure copy in role="alert" and keeps the text', async () => {
    const user = userEvent.setup()
    m.add.mockResolvedValue({ success: false, error: 'This sitting is not open.' })
    renderTable()
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByRole('textbox'), 'keep me')
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This sitting is not open.')
    expect(within(dialog).getByRole('textbox')).toHaveValue('keep me')
  })

  it('shows "Service error. Please try again." when the action rejects', async () => {
    const user = userEvent.setup()
    m.add.mockRejectedValue(new Error('boom'))
    renderTable()
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByRole('textbox'), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Service error. Please try again.',
    )
  })

  it('is available on a closed sitting', async () => {
    const user = userEvent.setup()
    renderTable([row()], { status: 'closed', mode: 'in_person' })
    expect(await openDialog(user)).toBeInTheDocument()
  })
})

describe('RowActions End exam dialog survives the row finishing (R1)', () => {
  it('keeps the dialog open with kind and text when the row stops running, and shows the ended copy on a failed submit', async () => {
    const user = userEvent.setup()
    m.end.mockResolvedValue({
      success: false,
      error: 'This attempt can no longer be ended here. Reload to see its current state.',
    })
    const t = renderTable()
    await user.click(screen.getByRole('button', { name: 'Actions for Run Candidate' }))
    await user.click(await screen.findByRole('menuitem', { name: 'End exam' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('radio', { name: 'Misconduct' }))
    await user.type(within(dialog).getByRole('textbox'), 'kept text')

    t.rerenderWith([row({ status: 'finished' })])

    const still = screen.getByRole('dialog')
    expect(within(still).getByRole('radio', { name: 'Misconduct' })).toBeChecked()
    expect(within(still).getByRole('textbox')).toHaveValue('kept text')

    await user.click(within(still).getByRole('button', { name: 'End exam' }))
    expect(await within(still).findByRole('alert')).toHaveTextContent(
      'This attempt can no longer be ended here. Reload to see its current state.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Actions for Run Candidate' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'End exam' })).toBeNull()
  })
  it('returns focus to the row menu trigger when Cancel closes the dialog after the row finished', async () => {
    const user = userEvent.setup()
    const t = renderTable()
    await user.click(screen.getByRole('button', { name: 'Actions for Run Candidate' }))
    await user.click(await screen.findByRole('menuitem', { name: 'End exam' }))
    const dialog = await screen.findByRole('dialog')
    t.rerenderWith([row({ status: 'finished' })])
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(dialog).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Actions for Run Candidate' })).toHaveFocus(),
    )
  })
})
