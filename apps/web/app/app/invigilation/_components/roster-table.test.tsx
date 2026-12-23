import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ENTRY_STATUS_LABEL } from '../../admin/internal-exams/sittings/_utils/entry-text'
import { ENTRY_STATUSES } from '../../admin/internal-exams/sittings/types'

vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: (p: { timeLimitSeconds: number; startedAt: number; onExpired: unknown }) => (
    <span
      data-testid="timer"
      data-limit={p.timeLimitSeconds}
      data-started={p.startedAt}
      data-expired-fn={typeof p.onExpired}
    />
  ),
}))

const mockAdmit = vi.hoisted(() => vi.fn())
vi.mock('../actions/admit-entry', () => ({ admitEntry: mockAdmit }))

import { rosterRow } from '../_test/roster-row-fixture'
import type { RosterRow } from '../queries'
import { RosterTable } from './roster-table'

const STARTED = Date.parse('2026-11-20T09:30:00Z')

function row(over: Partial<RosterRow> = {}): RosterRow {
  return rosterRow({
    entryId: 'e-1',
    name: 'Bea Candidate',
    subjectShort: 'MET',
    status: 'ready',
    sessionId: null,
    startedAtMs: null,
    totalQuestions: null,
    answeredCount: null,
    timeLimitSeconds: null,
    lastActivity: null,
    score: null,
    passed: null,
    admittedAt: null,
    noteCount: 0,
    endReason: null,
    endActor: null,
    ...over,
  })
}

type Admit = Parameters<typeof RosterTable>[0]['admit']
const OPEN: Admit = { status: 'open', mode: 'in_person' }

function renderTable(rows: RosterRow[], totalCount = rows.length, admit: Admit = null) {
  return render(<RosterTable rows={rows} totalCount={totalCount} birthDates={null} admit={admit} />)
}

function rowOf(name: string): HTMLTableRowElement {
  const tr = screen.getByText(name).closest('tr')
  if (!tr) throw new Error(`no row for ${name}`)
  return tr
}

function cellOf(name: string, header: string): HTMLElement {
  const ths = Array.from(document.querySelectorAll('thead th'))
  const idx = ths.findIndex((th) => th.textContent?.trim() === header)
  if (idx < 0) throw new Error(`no header ${header}`)
  const cell = rowOf(name).cells[idx]
  if (!cell) throw new Error(`no cell ${header}`)
  return cell
}

const RUNNING = row({
  entryId: 'e-run',
  name: 'Run Candidate',
  status: 'running',
  sessionId: 's-1',
  startedAtMs: STARTED,
  totalQuestions: 40,
  answeredCount: 12,
  timeLimitSeconds: 3600,
  lastActivity: '2026-11-20T09:41:07Z',
})

describe('RosterTable rows', () => {
  it('renders headers and one row per entry with name, subject, status, answered', () => {
    renderTable([RUNNING, row({ entryId: 'e-2', name: 'Cy Candidate', status: 'no_code' })])
    for (const h of ['Candidate', 'Status', 'Answered', 'Time left', 'Result']) {
      expect(screen.getByRole('columnheader', { name: h })).toBeInTheDocument()
    }
    expect(document.querySelectorAll('tbody tr')).toHaveLength(2)
    const r = rowOf('Run Candidate')
    expect(within(r).getByText(/MET/)).toBeInTheDocument()
    expect(cellOf('Run Candidate', 'Status')).toHaveTextContent(ENTRY_STATUS_LABEL.running)
    expect(cellOf('Run Candidate', 'Answered')).toHaveTextContent('12 / 40')
    expect(cellOf('Cy Candidate', 'Status')).toHaveTextContent(ENTRY_STATUS_LABEL.no_code)
  })

  it.each(ENTRY_STATUSES)('shows the neutral label with no icon for status %s', (status) => {
    renderTable([row({ status })])
    const cell = cellOf('Bea Candidate', 'Status')
    expect(cell).toHaveTextContent(ENTRY_STATUS_LABEL[status])
    expect(cell.querySelector('svg')).toBeNull()
  })

  it('shows Passed with a success icon and the rounded score for a finished pass', () => {
    renderTable([row({ status: 'finished', passed: true, score: 82.4 })])
    const cell = cellOf('Bea Candidate', 'Result')
    expect(cell).toHaveTextContent('Passed')
    expect(cell).toHaveTextContent('82%')
    expect(cell.querySelector('svg.text-success')).not.toBeNull()
  })

  it('shows Failed with a danger icon for a finished fail', () => {
    renderTable([row({ status: 'finished', passed: false, score: 41 })])
    const cell = cellOf('Bea Candidate', 'Result')
    expect(cell).toHaveTextContent('Failed')
    expect(cell.querySelector('svg.text-danger')).not.toBeNull()
  })

  it.each<RosterRow['status']>(['running', 'voided_attempt', 'ready', 'finished'])(
    'shows an em dash in Result for %s without a graded outcome',
    (status) => {
      renderTable([row({ status, passed: null })])
      expect(cellOf('Bea Candidate', 'Result')).toHaveTextContent(/^—$/)
    },
  )
})

describe('RosterTable time left', () => {
  it('renders the countdown for a running row with the session timing', () => {
    renderTable([RUNNING])
    const t = within(cellOf('Run Candidate', 'Time left')).getByTestId('timer')
    expect(t).toHaveAttribute('data-limit', '3600')
    expect(t).toHaveAttribute('data-started', String(STARTED))
    expect(t).toHaveAttribute('data-expired-fn', 'function')
  })

  it('shows an em dash for non-running rows', () => {
    renderTable([{ ...RUNNING, status: 'finished' }])
    expect(cellOf('Run Candidate', 'Time left')).toHaveTextContent(/^—$/)
    expect(screen.queryByTestId('timer')).not.toBeInTheDocument()
  })

  it('shows an em dash for a running row with no start time', () => {
    renderTable([{ ...RUNNING, startedAtMs: null }])
    expect(cellOf('Run Candidate', 'Time left')).toHaveTextContent(/^—$/)
    expect(screen.queryByTestId('timer')).not.toBeInTheDocument()
  })
})

describe('RosterTable expand', () => {
  it('toggles aria-expanded and shows last activity in UTC', () => {
    renderTable([RUNNING])
    const btn = within(rowOf('Run Candidate')).getByRole('button')
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/Last activity/)).not.toBeInTheDocument()
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/Last activity \(UTC\):\s*09:41:07/)).toBeInTheDocument()
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows an em dash when there is no last activity', () => {
    renderTable([row()])
    fireEvent.click(within(rowOf('Bea Candidate')).getByRole('button'))
    expect(screen.getByText(/Last activity \(UTC\):\s*—/)).toBeInTheDocument()
  })

  it('keeps a row expanded across a re-render with new row objects of the same entryId', () => {
    const { rerender } = renderTable([RUNNING])
    fireEvent.click(within(rowOf('Run Candidate')).getByRole('button'))
    rerender(
      <RosterTable
        rows={[{ ...RUNNING, answeredCount: 20 }]}
        totalCount={1}
        birthDates={null}
        admit={null}
      />,
    )
    expect(within(rowOf('Run Candidate')).getByRole('button')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(screen.getByText(/Last activity \(UTC\)/)).toBeInTheDocument()
  })

  it('hides Answered and Result columns below lg and repeats them in the expanded row', () => {
    renderTable([{ ...RUNNING, status: 'finished', passed: true, score: 90 }])
    for (const h of ['Answered', 'Result']) {
      expect(screen.getByRole('columnheader', { name: h })).toHaveClass('max-lg:hidden')
      expect(cellOf('Run Candidate', h)).toHaveClass('max-lg:hidden')
    }
    fireEvent.click(within(rowOf('Run Candidate')).getByRole('button'))
    const small = Array.from(document.querySelectorAll('.lg\\:hidden'))
    const text = small.map((e) => e.textContent).join(' | ')
    expect(text).toMatch(/Answered/)
    expect(text).toContain('12 / 40')
    expect(text).toMatch(/Result/)
    expect(text).toContain('Passed')
  })
})

describe('RosterTable caption and empty state', () => {
  it('shows "Showing N of M" when the total exceeds the rows', () => {
    renderTable([row(), row({ entryId: 'e-2', name: 'Cy' })], 501)
    expect(screen.getByText('Showing 2 of 501')).toBeInTheDocument()
  })

  it('shows no caption when every row is loaded', () => {
    renderTable([row()], 1)
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument()
  })

  it('shows the empty message for zero rows', () => {
    renderTable([], 0)
    expect(screen.getByText('No candidates in this sitting.')).toBeInTheDocument()
  })
})

describe('RosterTable markup', () => {
  it('puts no whitespace-normal class on Status or Result cells', () => {
    renderTable([row({ status: 'finished', passed: true, score: 90 })])
    for (const h of ['Status', 'Result']) {
      expect(cellOf('Bea Candidate', h).outerHTML).not.toContain('whitespace-normal')
    }
  })

  it('constrains the actions cell width and wraps the error inside it', () => {
    renderTable([row()], 1, OPEN)
    const cell = screen.getByRole('table').querySelector('tbody tr:last-child td:last-child')
    expect(cell?.className).toMatch(/\bw-1\/4\b/)
    expect(cell?.className).toContain('whitespace-normal')
  })

  it('renders none of the question or answer fields it is handed', () => {
    const { container } = renderTable([
      row({
        questionId: 'q-secret-id',
        answer: 'ans-secret',
      } as unknown as Partial<RosterRow>),
    ])
    for (const junk of ['q-secret-id', 'ans-secret']) {
      expect(container.innerHTML).not.toContain(junk)
    }
  })
})

const ADMIT_NAME = 'ID checked — admit: Bea Candidate (MET)'
const admitBtn = () => screen.queryByRole('button', { name: ADMIT_NAME })

describe('RosterTable admit', () => {
  it('shows the Admit button for an unadmitted sessionless row when open', () => {
    renderTable([row()], 1, OPEN)
    expect(admitBtn()).toBeInTheDocument()
  })

  it('gives the actions column a width only when it exists (open or closed)', () => {
    const { container, rerender } = renderTable([row()], 1, OPEN)
    const widthCells = () => container.querySelectorAll('th.w-1\\/4, td.w-1\\/4')
    expect(widthCells()).toHaveLength(2)
    rerender(
      <RosterTable
        rows={[row()]}
        totalCount={1}
        birthDates={null}
        admit={{ ...OPEN, status: 'closed' }}
      />,
    )
    expect(widthCells()).toHaveLength(2)
    for (const admit of [{ ...OPEN, status: 'scheduled' as const }, null]) {
      rerender(<RosterTable rows={[row()]} totalCount={1} birthDates={null} admit={admit} />)
      expect(widthCells()).toHaveLength(0)
    }
  })

  it('uses the remote label for a remote sitting', () => {
    renderTable([row()], 1, { ...OPEN, mode: 'remote' })
    expect(
      screen.getByRole('button', { name: 'ID and room checked — admit: Bea Candidate (MET)' }),
    ).toBeInTheDocument()
  })

  it.each(['scheduled', 'closed'] as const)('shows no Admit button for a %s sitting', (status) => {
    renderTable([row()], 1, { ...OPEN, status })
    expect(admitBtn()).not.toBeInTheDocument()
  })

  it('shows no Admit button for an admitted row or a running row', () => {
    renderTable(
      [
        row({ admittedAt: '2026-11-20T09:30:00Z' }),
        row({ entryId: 'e-2', name: 'Cy', status: 'running', sessionId: 's-2' }),
      ],
      2,
      OPEN,
    )
    expect(screen.queryAllByRole('button', { name: /admit/ })).toHaveLength(0)
  })

  it.each(['voided_attempt', 'discarded'] as const)(
    'shows an Admit button for a %s row',
    (status) => {
      renderTable([row({ status, sessionId: 's-3' })], 1, OPEN)
      expect(admitBtn()).toBeInTheDocument()
    },
  )

  it('renders no button when admit is null', () => {
    renderTable([row()], 1, null)
    expect(admitBtn()).not.toBeInTheDocument()
  })

  it.each([{ ...OPEN, status: 'scheduled' as const }, null])(
    'has no Actions header and 6 cells per row when admit is %j',
    (admit) => {
      renderTable([row()], 1, admit)
      expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument()
      expect(document.querySelectorAll('thead th')).toHaveLength(6)
      expect(document.querySelectorAll('tbody tr:first-child td')).toHaveLength(6)
      fireEvent.click(within(rowOf('Bea Candidate')).getByRole('button'))
      expect(document.querySelector('tbody tr:nth-child(2) td[colspan]')).toHaveAttribute(
        'colspan',
        '5',
      )
    },
  )

  it('spans the detail row across 6 cells beside the first when open', () => {
    renderTable([row()], 1, OPEN)
    fireEvent.click(screen.getByRole('button', { name: /details for Bea/ }))
    expect(document.querySelector('tbody tr:nth-child(2) td[colspan]')).toHaveAttribute(
      'colspan',
      '6',
    )
  })

  it('has an Actions header with an sr-only label and 7 columns', () => {
    renderTable([row()], 1, OPEN)
    const th = screen.getByRole('columnheader', { name: 'Actions' })
    expect(th).not.toHaveClass('sr-only')
    expect(within(th).getByText('Actions')).toHaveClass('sr-only')
    expect(document.querySelectorAll('thead th')).toHaveLength(7)
  })

  it('shows Admitted in the Status cell only for an admitted row', () => {
    renderTable(
      [row({ admittedAt: '2026-11-20T09:30:00Z' }), row({ entryId: 'e-2', name: 'Cy' })],
      2,
      OPEN,
    )
    expect(cellOf('Bea Candidate', 'Status')).toHaveTextContent('Admitted')
    expect(cellOf('Cy', 'Status')).not.toHaveTextContent('Admitted')
  })

  it('shows Admitted (UTC) in the expanded row only when admitted, with colSpan 6', () => {
    renderTable([row({ admittedAt: '2026-11-20T09:41:07Z' })], 1, OPEN)
    fireEvent.click(within(rowOf('Bea Candidate')).getByRole('button', { name: /details for/i }))
    expect(screen.getByText(/Admitted \(UTC\):\s*09:41:07/)).toBeInTheDocument()
    expect(screen.getByText(/Last activity/).closest('td')).toHaveAttribute('colspan', '6')
  })

  it('omits Admitted (UTC) from the expanded row when unadmitted', () => {
    renderTable([row()], 1, OPEN)
    fireEvent.click(within(rowOf('Bea Candidate')).getByRole('button', { name: /details for/i }))
    expect(screen.queryByText(/Admitted \(UTC\)/)).not.toBeInTheDocument()
  })

  it('names the candidate in the alert; only a success for that entry clears it', async () => {
    mockAdmit.mockResolvedValueOnce({ success: false, error: 'This sitting is not open.' })
    renderTable([row(), row({ entryId: 'e-2', name: 'Cy' })], 2, OPEN)
    fireEvent.click(admitBtn() as HTMLElement)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bea Candidate (MET): This sitting is not open.',
    )
    mockAdmit.mockResolvedValueOnce({ success: true })
    fireEvent.click(screen.getByRole('button', { name: 'ID checked — admit: Cy (MET)' }))
    await waitFor(() => expect(mockAdmit).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Bea Candidate (MET): This sitting is not open.',
    )
    mockAdmit.mockResolvedValueOnce({ success: true })
    fireEvent.click(admitBtn() as HTMLElement)
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('drops the error when its entry is admitted elsewhere', async () => {
    mockAdmit.mockResolvedValueOnce({ success: false, error: 'This sitting is not open.' })
    const { rerender } = renderTable([row()], 1, OPEN)
    fireEvent.click(admitBtn() as HTMLElement)
    await screen.findByRole('alert')
    rerender(
      <RosterTable
        rows={[row({ admittedAt: '2026-11-20T09:30:00Z' })]}
        totalCount={1}
        birthDates={null}
        admit={OPEN}
      />,
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('drops the error when the sitting closes', async () => {
    mockAdmit.mockResolvedValueOnce({ success: false, error: 'This sitting is not open.' })
    const { rerender } = renderTable([row()], 1, OPEN)
    fireEvent.click(admitBtn() as HTMLElement)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    rerender(
      <RosterTable
        rows={[row()]}
        totalCount={1}
        birthDates={null}
        admit={{ ...OPEN!, status: 'closed' }}
      />,
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('drops the error when its entry leaves the roster', async () => {
    mockAdmit.mockResolvedValueOnce({ success: false, error: 'This sitting is not open.' })
    const { rerender } = renderTable([row()], 1, OPEN)
    fireEvent.click(admitBtn() as HTMLElement)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    rerender(
      <RosterTable
        rows={[row({ entryId: 'e-9' })]}
        totalCount={1}
        birthDates={null}
        admit={OPEN}
      />,
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the service error when admitEntry rejects', async () => {
    mockAdmit.mockRejectedValueOnce(new Error('boom'))
    renderTable([row()], 1, OPEN)
    fireEvent.click(admitBtn() as HTMLElement)
    expect(await screen.findByRole('alert')).toHaveTextContent('Service error. Please try again.')
  })
})

const CLOSED: Admit = { status: 'closed', mode: 'in_person' }
const WITH_SESSION = row({ status: 'running', sessionId: 's-1', name: 'Sess Candidate' })
const menuBtn = (name: string) => screen.queryByRole('button', { name: `Actions for ${name}` })

describe('RosterTable actions column (A37)', () => {
  it('has the Actions header, a menu-only cell and detail colSpan 6 for a closed sitting', () => {
    renderTable([WITH_SESSION], 1, CLOSED)
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument()
    expect(document.querySelectorAll('thead th')).toHaveLength(7)
    expect(document.querySelectorAll('tbody tr:first-child td')).toHaveLength(7)
    expect(menuBtn('Sess Candidate')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /admit/ })).not.toBeInTheDocument()
    fireEvent.click(within(rowOf('Sess Candidate')).getByRole('button', { name: /details for/i }))
    expect(document.querySelector('tbody tr:nth-child(2) td[colspan]')).toHaveAttribute(
      'colspan',
      '6',
    )
  })

  it('has no Actions header and colSpan 5 for a scheduled sitting', () => {
    renderTable([WITH_SESSION], 1, { ...OPEN, status: 'scheduled' })
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument()
    expect(menuBtn('Sess Candidate')).not.toBeInTheDocument()
    fireEvent.click(within(rowOf('Sess Candidate')).getByRole('button', { name: /details for/i }))
    expect(document.querySelector('tbody tr:nth-child(2) td[colspan]')).toHaveAttribute(
      'colspan',
      '5',
    )
  })
})

describe('RosterTable actions cell (A11)', () => {
  it('shows the menu iff the row has a session, on an open sitting', () => {
    renderTable([WITH_SESSION, row({ entryId: 'e-2', name: 'No Session' })], 2, OPEN)
    expect(menuBtn('Sess Candidate')).toBeInTheDocument()
    expect(screen.getByText('No Session')).toBeInTheDocument()
    expect(menuBtn('No Session')).not.toBeInTheDocument()
  })

  it('shows Admit and the menu side by side for a voided_attempt row with a session', () => {
    renderTable(
      [row({ status: 'voided_attempt', sessionId: 's-9', name: 'Void Candidate' })],
      1,
      OPEN,
    )
    expect(
      screen.getByRole('button', { name: 'ID checked — admit: Void Candidate (MET)' }),
    ).toBeInTheDocument()
    expect(menuBtn('Void Candidate')).toBeInTheDocument()
  })

  it('shows neither Admit nor the menu, and no Actions column, when admit is null', () => {
    renderTable([WITH_SESSION], 1, null)
    expect(screen.getByText('Sess Candidate')).toBeInTheDocument()
    expect(menuBtn('Sess Candidate')).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument()
  })

  it('offers Add note in the menu', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    renderTable([WITH_SESSION], 1, CLOSED)
    await user.click(menuBtn('Sess Candidate') as HTMLElement)
    expect(await screen.findByRole('menuitem', { name: 'Add note' })).toBeInTheDocument()
  })
})
