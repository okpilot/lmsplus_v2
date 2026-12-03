import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: () => <span data-testid="timer" />,
}))
vi.mock('../actions/admit-entry', () => ({ admitEntry: vi.fn() }))
vi.mock('../actions/add-attempt-note', () => ({ addAttemptNote: vi.fn() }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: vi.fn() }))
vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: vi.fn() }))

import type { RosterRow } from '../queries'
import { RosterTable } from './roster-table'

function row(over: Partial<RosterRow> = {}): RosterRow {
  return {
    entryId: 'e-1',
    name: 'Run Candidate',
    subjectShort: 'MET',
    subjectName: 'Meteorology',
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
    endReasonText: null,
    endedAt: null,
    email: 'run@example.com',
    code: 'ABCD-1234',
    codeExpiresAt: '2026-12-01T18:00:00Z',
    codeEmailedAt: '2026-11-30T08:00:00Z',
    ...over,
  }
}

type Role = 'admin' | 'instructor'
function renderAs(role: Role, r: RosterRow) {
  return render(
    <RosterTable
      rows={[r]}
      totalCount={1}
      admit={{ status: 'open', mode: 'in_person' }}
      viewer={{ userId: 'u-1', role }}
      sittingId="sit-1"
    />,
  )
}
const expand = () =>
  userEvent.click(screen.getByRole('button', { name: /details for Run Candidate/i }))

describe('roster row details (#1916)', () => {
  it('shows an admin the email under the name', () => {
    renderAs('admin', row())
    expect(screen.getByText('run@example.com')).toBeInTheDocument()
  })

  it('shows an admin the access code and a copy button after expanding', async () => {
    renderAs('admin', row())
    await expand()
    expect(screen.getByText('ABCD-1234')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument()
  })

  it('shows the full subject name after expanding', async () => {
    renderAs('admin', row())
    await expand()
    expect(screen.getByText(/Meteorology/)).toBeInTheDocument()
  })

  it('shows the sent-at marker when the code was emailed', async () => {
    renderAs('admin', row())
    await expand()
    expect(screen.getByText(/^Sent /)).toBeInTheDocument()
  })

  it('shows no sent-at marker when the code was never emailed', async () => {
    renderAs('admin', row({ codeEmailedAt: null }))
    await expand()
    expect(screen.queryByText(/^Sent /)).not.toBeInTheDocument()
  })

  it('shows an instructor neither email nor code', async () => {
    renderAs('instructor', row({ email: null, code: null }))
    await expand()
    expect(screen.queryByText('run@example.com')).not.toBeInTheDocument()
    expect(screen.queryByText('ABCD-1234')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /copy/i })).not.toBeInTheDocument()
  })

  it('shows the subject name to an instructor', async () => {
    renderAs('instructor', row({ email: null, code: null }))
    await expand()
    expect(screen.getByText(/Meteorology/)).toBeInTheDocument()
  })

  it('hides the code for a status that does not show codes', async () => {
    renderAs('admin', row({ status: 'expired' }))
    await expand()
    expect(screen.queryByText('ABCD-1234')).not.toBeInTheDocument()
  })
})
