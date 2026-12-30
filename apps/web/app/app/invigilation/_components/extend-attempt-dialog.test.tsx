import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: () => <span data-testid="timer" />,
}))
const m = vi.hoisted(() => ({ extend: vi.fn() }))
vi.mock('../actions/extend-attempt', () => ({ extendAttempt: m.extend }))
vi.mock('../actions/end-attempt', () => ({ endAttempt: vi.fn() }))
vi.mock('../actions/admit-entry', () => ({ admitEntry: vi.fn() }))
vi.mock('../actions/add-attempt-note', () => ({ addAttemptNote: vi.fn() }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: vi.fn() }))
vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: vi.fn() }))

import { startServerClock } from '@/lib/server-clock.testkit'
import type { RosterRow } from '../queries'
import { RosterTable } from './roster-table'

const SITTING = 'sit-1'

function row(over: Partial<RosterRow> = {}): RosterRow {
  return {
    entryId: 'e-1',
    userId: 'u-1',
    name: 'Run Candidate',
    subjectShort: 'MET',
    status: 'running',
    sessionId: 's-1',
    startedAtMs: Date.now() - 60_000,
    totalQuestions: 40,
    answeredCount: 12,
    timeLimitSeconds: 1800,
    lastActivity: null,
    score: null,
    passed: null,
    admittedAt: null,
    noteCount: 0,
    endReason: null,
    endActor: null,
    endReasonText: null,
    endedAt: null,
    subjectName: 'Meteorology',
    email: null,
    code: null,
    codeExpiresAt: null,
    codeEmailedAt: null,
    extraSeconds: 0,
    ...over,
  }
}

type Admit = Parameters<typeof RosterTable>[0]['admit']
const OPEN: Admit = { status: 'open', mode: 'in_person' }
const fetchMock = vi.fn()

const tableEl = (rows: RosterRow[]) => (
  <RosterTable
    rows={rows}
    totalCount={rows.length}
    birthDates={null}
    admit={OPEN}
    viewer={{ userId: 'u-1', role: 'instructor' }}
    sittingId={SITTING}
  />
)

function renderTable(rows: RosterRow[] = [row()]) {
  return render(tableEl(rows))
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

async function openDialog(user: User) {
  await user.click(trigger())
  await user.click(await screen.findByRole('menuitem', { name: 'Extend time' }))
  return screen.findByRole('dialog')
}

const submit = (d: HTMLElement) => within(d).getByRole('button', { name: 'Extend time' })
const radio = (d: HTMLElement, label: string) => within(d).getByRole('radio', { name: label })
const isDisabled = (el: HTMLElement) =>
  el.hasAttribute('disabled') ||
  el.getAttribute('aria-disabled') === 'true' ||
  el.hasAttribute('data-disabled')

describe('Extend time dialog (AC 6)', () => {
  it('is titled "Extend time" with the lead "<name>, <subject>."', async () => {
    renderTable()
    const d = await openDialog(userEvent.setup())
    expect(
      within(d).getByText('Extend time', { selector: '[data-slot="dialog-title"], h2' }),
    ).toBeInTheDocument()
    expect(d).toHaveTextContent('Run Candidate, MET.')
  })

  it('offers +5 / +10 / +15 min with +5 selected by default', async () => {
    renderTable()
    const d = await openDialog(userEvent.setup())
    expect(within(d).getAllByRole('radio')).toHaveLength(3)
    expect(radio(d, '+5 min')).toBeChecked()
    expect(radio(d, '+10 min')).not.toBeChecked()
    expect(radio(d, '+15 min')).not.toBeChecked()
  })

  it('shows no "added so far" caption when nothing was added', async () => {
    renderTable()
    const d = await openDialog(userEvent.setup())
    expect(d).not.toHaveTextContent('added so far')
  })

  it('shows "{N} min added so far, up to 30 min." and disables presets over the cap', async () => {
    renderTable([row({ extraSeconds: 1500 })])
    const d = await openDialog(userEvent.setup())
    expect(d).toHaveTextContent('25 min added so far, up to 30 min.')
    expect(isDisabled(radio(d, '+5 min'))).toBe(false)
    expect(isDisabled(radio(d, '+10 min'))).toBe(true)
    expect(isDisabled(radio(d, '+15 min'))).toBe(true)
  })

  it("dims a disabled preset's text and shows a not-allowed cursor on its label", async () => {
    renderTable([row({ extraSeconds: 1500 })])
    const d = await openDialog(userEvent.setup())
    const disabledRadio = radio(d, '+10 min')
    expect(disabledRadio).toHaveAttribute('data-disabled')
    const disabledLabel = disabledRadio.closest('label')
    const disabledText = disabledLabel?.lastElementChild
    expect(disabledText).toHaveClass('peer-data-disabled:opacity-disabled')
    expect(disabledLabel).toHaveClass('has-data-disabled:cursor-not-allowed')
    expect(disabledRadio).toHaveClass('peer')
    expect(disabledRadio.parentElement).toBe(disabledText?.parentElement)
    expect(
      disabledRadio.compareDocumentPosition(disabledText as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const enabledRadio = radio(d, '+5 min')
    expect(enabledRadio).not.toHaveAttribute('data-disabled')
    expect(enabledRadio.closest('label')).toHaveClass('cursor-pointer')
  })

  it('limits the reason to 500 chars with an x / 500 counter', async () => {
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    const box = within(d).getByRole('textbox')
    expect(box).toHaveAttribute('maxlength', '500')
    await user.type(box, 'abc')
    expect(within(d).getByText('3 / 500')).toBeInTheDocument()
  })

  it('disables submit while the reason is blank', async () => {
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    expect(submit(d)).toBeDisabled()
    await user.type(within(d).getByRole('textbox'), '   ')
    expect(submit(d)).toBeDisabled()
    await user.type(within(d).getByRole('textbox'), 'x')
    expect(submit(d)).toBeEnabled()
  })

  it('submits the default +5 as { sessionId, sittingId, seconds: 300, reason }', async () => {
    m.extend.mockResolvedValue({ success: true })
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await user.type(within(d).getByRole('textbox'), '  late start ')
    await user.click(submit(d))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(m.extend).toHaveBeenCalledTimes(1)
    expect(m.extend).toHaveBeenCalledWith({
      sessionId: 's-1',
      sittingId: SITTING,
      seconds: 300,
      reason: 'late start',
    })
  })

  it.each([
    ['+10 min', 600],
    ['+15 min', 900],
  ])('submits "%s" as seconds %s', async (label, seconds) => {
    m.extend.mockResolvedValue({ success: true })
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await user.click(radio(d, label))
    await user.type(within(d).getByRole('textbox'), 'x')
    await user.click(submit(d))
    await waitFor(() => expect(m.extend).toHaveBeenCalledTimes(1))
    expect(m.extend).toHaveBeenCalledWith(expect.objectContaining({ seconds }))
  })

  it('disables Cancel and submit while pending', async () => {
    m.extend.mockReturnValue(new Promise(() => {}))
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await user.type(within(d).getByRole('textbox'), 'x')
    await user.click(submit(d))
    await waitFor(() => expect(within(d).getByRole('button', { name: 'Cancel' })).toBeDisabled())
    expect(within(d).getByRole('button', { name: /Extend time/ })).toBeDisabled()
  })

  it('shows the action error in role="alert" and keeps the reason', async () => {
    const error = 'Time can no longer be added to this attempt. Reload to see its current state.'
    m.extend.mockResolvedValue({ success: false, error })
    renderTable()
    const user = userEvent.setup()
    const d = await openDialog(user)
    await user.type(within(d).getByRole('textbox'), 'keep me')
    await user.click(submit(d))
    expect(await within(d).findByRole('alert')).toHaveTextContent(error)
    expect(within(d).getByRole('textbox')).toHaveValue('keep me')
    expect(d).toBeInTheDocument()
  })

  it('resets the reason, preset and error on Cancel', async () => {
    m.extend.mockResolvedValue({ success: false, error: 'Invalid input' })
    renderTable()
    const user = userEvent.setup()
    let d = await openDialog(user)
    await user.click(radio(d, '+15 min'))
    await user.type(within(d).getByRole('textbox'), 'abc')
    await user.click(submit(d))
    await within(d).findByRole('alert')
    await user.click(within(d).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    d = await openDialog(user)
    expect(within(d).getByRole('textbox')).toHaveValue('')
    expect(radio(d, '+5 min')).toBeChecked()
    expect(within(d).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('on success closes, resets and fires onDone once (expanded row reloads its notes)', async () => {
    m.extend.mockResolvedValue({ success: true })
    renderTable([row({ noteCount: 1 })])
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /details for Run Candidate/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const before = fetchMock.mock.calls.length
    const d = await openDialog(user)
    await user.type(within(d).getByRole('textbox'), 'x')
    await user.click(submit(d))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(before + 1))
  })

  it('clears the choice and disables submit when the selected preset no longer fits', async () => {
    m.extend.mockResolvedValue({ success: true })
    const view = renderTable([row({ extraSeconds: 900 })])
    const user = userEvent.setup()
    const d = await openDialog(user)
    await user.click(radio(d, '+15 min'))
    expect(radio(d, '+15 min')).toBeChecked()
    view.rerender(tableEl([row({ extraSeconds: 1500 })]))
    expect(within(d).queryAllByRole('radio', { checked: true })).toEqual([])
    expect(isDisabled(radio(d, '+5 min'))).toBe(false)
    await user.type(within(d).getByRole('textbox'), 'x')
    expect(submit(d)).toBeDisabled()
    expect(m.extend).not.toHaveBeenCalled()
    await user.click(radio(d, '+5 min'))
    await user.click(submit(d))
    await waitFor(() => expect(m.extend).toHaveBeenCalledTimes(1))
    expect(m.extend).toHaveBeenCalledWith(expect.objectContaining({ seconds: 300 }))
  })

  it('checks nothing and disables submit when the cap is reached (F3)', async () => {
    const view = renderTable([row({ extraSeconds: 900 })])
    const user = userEvent.setup()
    const d = await openDialog(user)
    await user.type(within(d).getByRole('textbox'), 'x')
    view.rerender(tableEl([row({ extraSeconds: 1800 })]))
    for (const l of ['+5 min', '+10 min', '+15 min']) {
      expect(radio(d, l)).not.toBeChecked()
      expect(isDisabled(radio(d, l))).toBe(true)
    }
    expect(submit(d)).toBeDisabled()
  })
})
