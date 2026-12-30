import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: () => <span data-testid="timer" />,
}))
vi.mock('../actions/extend-attempt', () => ({ extendAttempt: vi.fn() }))
vi.mock('../actions/end-attempt', () => ({ endAttempt: vi.fn() }))
vi.mock('../actions/admit-entry', () => ({ admitEntry: vi.fn() }))
vi.mock('../actions/add-attempt-note', () => ({ addAttemptNote: vi.fn() }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: vi.fn() }))
vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: vi.fn() }))

import { startServerClock } from '@/lib/server-clock.testkit'
import type { RosterRow } from '../queries'
import { RosterTable } from './roster-table'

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

function renderTable(rows: RosterRow[], admit: Admit = OPEN) {
  return render(
    <RosterTable
      rows={rows}
      totalCount={rows.length}
      birthDates={null}
      admit={admit}
      viewer={{ userId: 'u-1', role: 'instructor' }}
      sittingId="sit-1"
    />,
  )
}

beforeEach(() =>
  startServerClock(
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ notes: [], totalCount: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  ),
)
afterEach(() => vi.unstubAllGlobals())

async function items(): Promise<string[]> {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Actions for Run Candidate' }))
  const menu = await screen.findByRole('menu')
  return within(menu)
    .getAllByRole('menuitem')
    .map((i) => i.textContent ?? '')
}

describe('RowActions "Extend time" item (AC 5)', () => {
  it('sits between Add note and End exam for a running timed row', async () => {
    renderTable([row()])
    expect(await items()).toEqual(['Add note', 'Extend time', 'End exam'])
  })

  it('is present on a closed sitting', async () => {
    renderTable([row()], { status: 'closed', mode: 'in_person' })
    expect(await items()).toContain('Extend time')
  })

  it.each(['finished', 'voided', 'voided_attempt', 'absent'] as const)(
    'is absent for a %s row',
    async (status) => {
      renderTable([row({ status })])
      expect(await items()).not.toContain('Extend time')
    },
  )

  it('is absent without a time limit', async () => {
    renderTable([row({ timeLimitSeconds: null })])
    expect(await items()).not.toContain('Extend time')
  })

  it('is absent at 1800 extra seconds', async () => {
    renderTable([row({ extraSeconds: 1800 })])
    expect(await items()).not.toContain('Extend time')
  })

  it('is absent once the deadline has passed', async () => {
    renderTable([row({ startedAtMs: Date.now() - 1_900_000 })])
    expect(await items()).not.toContain('Extend time')
  })

  it('disappears at 0:00 without a refresh', async () => {
    renderTable([row({ startedAtMs: Date.now() - 1_798_500 })])
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Actions for Run Candidate' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).queryByRole('menuitem', { name: 'Extend time' })).not.toBeNull()
    await waitFor(
      () => expect(within(menu).queryByRole('menuitem', { name: 'Extend time' })).toBeNull(),
      { timeout: 4000 },
    )
  })
})
