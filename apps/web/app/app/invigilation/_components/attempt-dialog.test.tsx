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

const expand = (user: ReturnType<typeof userEvent.setup>, name = 'Run Candidate') =>
  user.click(screen.getByRole('button', { name: new RegExp(`details for ${name}`, 'i') }))

async function openAdd(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Actions for Run Candidate' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Add note' }))
  return screen.findByRole('dialog')
}

async function openEdit(user: ReturnType<typeof userEvent.setup>) {
  fetchMock.mockResolvedValue(notesBody([note({ text: 'Original text' })]))
  await expand(user)
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  return screen.findByRole('dialog')
}

describe('AttemptDialog add mode (A13)', () => {
  it('has a min-h-field-note textarea limited to 1000 chars and a sm:max-w-dialog-md dialog', async () => {
    const user = userEvent.setup()
    renderTable()
    const dialog = await openAdd(user)
    const box = within(dialog).getByRole('textbox')
    expect(box.className).toContain('min-h-field-note')
    expect(box).toHaveAttribute('maxlength', '1000')
    expect(dialog.className).toContain('sm:max-w-dialog-md')
  })

  it('labels the textarea and shows an "n / 1000" hint', async () => {
    const user = userEvent.setup()
    renderTable()
    const dialog = await openAdd(user)
    await user.type(within(dialog).getByRole('textbox'), 'abc')
    expect(within(dialog).getByText('3 / 1000')).toBeInTheDocument()
    expect(within(dialog).getByRole('textbox')).toHaveAccessibleName()
  })

  it('resets text and error on Cancel', async () => {
    const user = userEvent.setup()
    m.add.mockResolvedValue({ success: false, error: 'Invalid input' })
    renderTable()
    let dialog = await openAdd(user)
    await user.type(within(dialog).getByRole('textbox'), 'abc')
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }))
    await within(dialog).findByRole('alert')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    dialog = await openAdd(user)
    expect(within(dialog).getByRole('textbox')).toHaveValue('')
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('AttemptDialog edit mode (A23)', () => {
  it('is titled "Edit note", prefilled, with submit "Save changes" disabled until changed', async () => {
    const user = userEvent.setup()
    renderTable()
    const dialog = await openEdit(user)
    expect(dialog).toHaveTextContent('Edit note')
    expect(dialog).toHaveTextContent('Saving replaces the current text.')
    const box = within(dialog).getByRole('textbox')
    expect(box).toHaveValue('Original text')
    const save = within(dialog).getByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()
    await user.type(box, '!')
    expect(save).toBeEnabled()
  })

  it('keeps submit disabled when the text is cleared or only whitespace-padded', async () => {
    const user = userEvent.setup()
    renderTable()
    const dialog = await openEdit(user)
    const box = within(dialog).getByRole('textbox')
    const save = within(dialog).getByRole('button', { name: 'Save changes' })
    await user.clear(box)
    expect(save).toBeDisabled()
    await user.type(box, '  Original text  ')
    expect(save).toBeDisabled()
  })

  it('calls editAttemptNote once with { noteId, sittingId, text } and closes on success', async () => {
    const user = userEvent.setup()
    m.edit.mockResolvedValue({ success: true })
    renderTable()
    const dialog = await openEdit(user)
    await user.type(within(dialog).getByRole('textbox'), ' plus')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(m.edit).toHaveBeenCalledTimes(1)
    expect(m.edit).toHaveBeenCalledWith({
      noteId: 'n-1',
      sittingId: SITTING,
      text: 'Original text plus',
    })
  })

  it('disables Cancel and submit while pending', async () => {
    const user = userEvent.setup()
    m.edit.mockReturnValue(new Promise(() => {}))
    renderTable()
    const dialog = await openEdit(user)
    await user.type(within(dialog).getByRole('textbox'), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled(),
    )
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeDisabled()
  })

  it('shows failure copy in role="alert" and keeps the edited text', async () => {
    const user = userEvent.setup()
    m.edit.mockResolvedValue({
      success: false,
      error: 'Only the author or an administrator can change this.',
    })
    renderTable()
    const dialog = await openEdit(user)
    await user.type(within(dialog).getByRole('textbox'), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Only the author or an administrator can change this.',
    )
    expect(within(dialog).getByRole('textbox')).toHaveValue('Original textx')
  })

  it('shows the service error when the action rejects', async () => {
    const user = userEvent.setup()
    m.edit.mockRejectedValue(new Error('boom'))
    renderTable()
    const dialog = await openEdit(user)
    await user.type(within(dialog).getByRole('textbox'), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Service error. Please try again.',
    )
  })

  it('resets to the initial text on close, and has the same sizing as add', async () => {
    const user = userEvent.setup()
    renderTable()
    let dialog = await openEdit(user)
    expect(dialog.className).toContain('sm:max-w-dialog-md')
    const box = within(dialog).getByRole('textbox')
    expect(box.className).toContain('min-h-field-note')
    expect(box).toHaveAttribute('maxlength', '1000')
    await user.type(box, ' junk')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('textbox')).toHaveValue('Original text')
  })
})
