import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: () => <span data-testid="timer" />,
}))
const m = vi.hoisted(() => ({ end: vi.fn(), admit: vi.fn() }))
vi.mock('../actions/end-attempt', () => ({ endAttempt: m.end }))
vi.mock('../actions/admit-entry', () => ({ admitEntry: m.admit }))
vi.mock('../actions/add-attempt-note', () => ({ addAttemptNote: vi.fn() }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: vi.fn() }))
vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: vi.fn() }))

import { startServerClock } from '@/lib/server-clock.testkit'
import { rosterRow } from '../_test/roster-row-fixture'
import type { RosterRow } from '../queries'
import { RosterTable } from './roster-table'

const SITTING = 'sit-1'
const TECHNICAL =
  'Ends the attempt as void. No score; it does not count as an attempt, and the student can sit this exam in a later sitting.'
const HINT = 'The candidate sees this text on their report.'

function row(over: Partial<RosterRow> = {}): RosterRow {
  return rosterRow({
    name: 'Run Candidate',
    status: 'running',
    sessionId: 's-1',
    totalQuestions: 40,
    answeredCount: 12,
    ...over,
  })
}

type Admit = Parameters<typeof RosterTable>[0]['admit']
const OPEN: Admit = { status: 'open', mode: 'in_person' }
const fetchMock = vi.fn()

function renderTable(rows: RosterRow[] = [row()], admit: Admit = OPEN) {
  return render(
    <RosterTable
      rows={rows}
      totalCount={rows.length}
      birthDates={null}
      admit={admit}
      viewer={{ userId: 'u-1', role: 'instructor' }}
      sittingId={SITTING}
    />,
  )
}

beforeEach(async () => {
  vi.resetAllMocks()
  await startServerClock(fetchMock)
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ notes: [], totalCount: 0 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

type User = ReturnType<typeof userEvent.setup>
const trigger = () => screen.getByRole('button', { name: 'Actions for Run Candidate' })

async function openMenu(user: User) {
  await user.click(trigger())
  return screen.findByRole('menu')
}

async function openDialog(user: User) {
  await openMenu(user)
  await user.click(await screen.findByRole('menuitem', { name: 'End exam' }))
  return screen.findByRole('dialog')
}

const submit = (d: HTMLElement) => within(d).getByRole('button', { name: 'End exam' })
const pick = (user: User, d: HTMLElement, label: string) =>
  user.click(within(d).getByRole('radio', { name: label }))

describe('RowActions "End exam" item (AC 4)', () => {
  it('is present for a running row on an open sitting, beside Add note', async () => {
    renderTable()
    const user = userEvent.setup()
    await openMenu(user)
    expect(screen.getByRole('menuitem', { name: 'End exam' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Add note' })).toBeInTheDocument()
  })

  it('is present on a closed sitting', async () => {
    renderTable([row()], { status: 'closed', mode: 'in_person' })
    const user = userEvent.setup()
    await openMenu(user)
    expect(screen.getByRole('menuitem', { name: 'End exam' })).toBeInTheDocument()
  })

  it.each(['finished', 'voided', 'voided_attempt', 'absent'] as const)(
    'is absent for a %s row; Add note unchanged',
    async (status) => {
      renderTable([row({ status })])
      const user = userEvent.setup()
      await openMenu(user)
      expect(screen.queryByRole('menuitem', { name: 'End exam' })).toBeNull()
      expect(screen.getByRole('menuitem', { name: 'Add note' })).toBeInTheDocument()
    },
  )

  it('is absent on a scheduled sitting', async () => {
    renderTable([row()], { status: 'scheduled', mode: 'in_person' })
    const user = userEvent.setup()
    if (screen.queryByRole('button', { name: 'Actions for Run Candidate' })) await openMenu(user)
    expect(screen.queryByRole('menuitem', { name: 'End exam' })).toBeNull()
  })
})

describe('End exam dialog (AC 5)', () => {
  it('is titled "End exam" with the sm:max-w-dialog-md width, the hint and both radios unchecked', async () => {
    renderTable()
    const d = await openDialog(userEvent.setup())
    expect(d.className).toContain('sm:max-w-dialog-md')
    expect(
      within(d).getByText('End exam', { selector: '[data-slot="dialog-title"], h2' }),
    ).toBeInTheDocument()
    expect(d).toHaveTextContent(HINT)
    for (const l of ['Misconduct', 'Technical or medical']) {
      expect(within(d).getByRole('radio', { name: l })).not.toBeChecked()
    }
    expect(within(d).getAllByRole('radio')).toHaveLength(2)
  })

  it('shows <name>, <subject>. and neither per-kind sentence until a kind is chosen', async () => {
    renderTable()
    const d = await openDialog(userEvent.setup())
    expect(d).toHaveTextContent('Run Candidate, MET.')
    expect(d).not.toHaveTextContent('counts as an attempt')
    expect(d).not.toHaveTextContent(TECHNICAL)
  })

  it('shows each radio its own sentence; misconduct counts as an attempt', async () => {
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await pick(user, d, 'Misconduct')
    expect(d).toHaveTextContent(
      'Ends the attempt as void for misconduct. No score; it counts as an attempt.',
    )
    expect(d).not.toHaveTextContent(TECHNICAL)
    await pick(user, d, 'Technical or medical')
    expect(d).toHaveTextContent(TECHNICAL)
    expect(d).not.toHaveTextContent('counts as an attempt')
  })

  it('limits the textarea to 500 chars with an x / 500 counter', async () => {
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    const box = within(d).getByRole('textbox')
    expect(box).toHaveAttribute('maxlength', '500')
    await user.type(box, 'abc')
    expect(within(d).getByText('3 / 500')).toBeInTheDocument()
  })

  it('disables submit until a kind is chosen and trimmed text is non-empty', async () => {
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    expect(submit(d)).toBeDisabled()
    await user.type(within(d).getByRole('textbox'), 'x')
    expect(submit(d)).toBeDisabled()
    await pick(user, d, 'Misconduct')
    expect(submit(d)).toBeEnabled()
    await user.clear(within(d).getByRole('textbox'))
    await user.type(within(d).getByRole('textbox'), '   ')
    expect(submit(d)).toBeDisabled()
  })

  it.each([
    ['Misconduct', 'misconduct'],
    ['Technical or medical', 'technical'],
  ])(
    'submits radio "%s" as reason %s with { sessionId, sittingId, text }',
    async (label, reason) => {
      m.end.mockResolvedValue({ success: true })
      renderTable()
      const user = userEvent.setup()
      const d = await openDialog(user)
      await pick(user, d, label)
      await user.type(within(d).getByRole('textbox'), 'power cut')
      await user.click(submit(d))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(m.end).toHaveBeenCalledTimes(1)
      expect(m.end).toHaveBeenCalledWith({
        sessionId: 's-1',
        sittingId: SITTING,
        reason,
        text: 'power cut',
      })
    },
  )

  it('disables Cancel and submit while pending', async () => {
    m.end.mockReturnValue(new Promise(() => {}))
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await pick(user, d, 'Misconduct')
    await user.type(within(d).getByRole('textbox'), 'x')
    await user.click(submit(d))
    await waitFor(() => expect(within(d).getByRole('button', { name: 'Cancel' })).toBeDisabled())
    expect(within(d).getByRole('button', { name: /End exam/ })).toBeDisabled()
  })

  it('dims every option label while pending', async () => {
    m.end.mockReturnValue(new Promise(() => {}))
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await pick(user, d, 'Misconduct')
    await user.type(within(d).getByRole('textbox'), 'x')
    await user.click(submit(d))
    await waitFor(() => expect(within(d).getByRole('button', { name: 'Cancel' })).toBeDisabled())
    for (const r of within(d).getAllByRole('radio')) {
      const label = r.closest('label')
      expect(label).toHaveClass('has-data-disabled:cursor-not-allowed')
      expect(label?.lastElementChild).toHaveClass('peer-data-disabled:opacity-disabled')
      expect(r).toHaveAttribute('data-disabled')
      expect(r).toHaveClass('peer')
      expect(r.parentElement).toBe(label?.lastElementChild?.parentElement)
      expect(
        r.compareDocumentPosition(label?.lastElementChild as Element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('shows the ended copy in role="alert" and keeps kind and text', async () => {
    m.end.mockResolvedValue({
      success: false,
      error: 'This attempt can no longer be ended here. Reload to see its current state.',
    })
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await pick(user, d, 'Technical or medical')
    await user.type(within(d).getByRole('textbox'), 'keep me')
    await user.click(submit(d))
    expect(await within(d).findByRole('alert')).toHaveTextContent(
      'This attempt can no longer be ended here. Reload to see its current state.',
    )
    expect(within(d).getByRole('textbox')).toHaveValue('keep me')
    expect(within(d).getByRole('radio', { name: 'Technical or medical' })).toBeChecked()
  })

  it('resets kind, text and error on Cancel', async () => {
    m.end.mockResolvedValue({ success: false, error: 'Invalid input' })
    renderTable()
    const user = userEvent.setup()
    let d = await openDialog(user)
    await pick(user, d, 'Misconduct')
    await user.type(within(d).getByRole('textbox'), 'abc')
    await user.click(submit(d))
    await within(d).findByRole('alert')
    await user.click(within(d).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    d = await openDialog(user)
    expect(within(d).getByRole('textbox')).toHaveValue('')
    expect(within(d).getByRole('radio', { name: 'Misconduct' })).not.toBeChecked()
    expect(within(d).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('returns focus to the row-menu trigger on close', async () => {
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await user.click(within(d).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(trigger()).toHaveFocus())
  })
})

describe('End exam success refresh (AC 7)', () => {
  it('fires onDone once: an expanded row reloads its notes after success', async () => {
    m.end.mockResolvedValue({ success: true })
    renderTable([row({ noteCount: 1 })])
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /details for Run Candidate/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const before = fetchMock.mock.calls.length
    const d = await openDialog(user)
    await pick(user, d, 'Misconduct')
    await user.type(within(d).getByRole('textbox'), 'x')
    await user.click(submit(d))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(before + 1))
  })
})
