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

import { rosterRow } from '../_test/roster-row-fixture'
import type { RosterRow } from '../queries'
import { RosterTable } from './roster-table'

const row = (over: Partial<RosterRow> = {}) =>
  rosterRow({
    name: 'Run Candidate',
    email: 'run@example.com',
    code: 'ABCD-1234',
    codeExpiresAt: '2026-12-01T18:00:00Z',
    codeEmailedAt: '2026-11-30T08:00:00Z',
    ...over,
  })

type Role = 'admin' | 'instructor'
function renderAs(role: Role, r: RosterRow) {
  return render(
    <RosterTable
      rows={[r]}
      totalCount={1}
      birthDates={null}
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

  it('shows an instructor the code and its copy button but no email', async () => {
    renderAs('instructor', row({ email: null }))
    await expand()
    expect(screen.queryByText('run@example.com')).not.toBeInTheDocument()
    expect(screen.getByText('ABCD-1234')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument()
  })

  it('shows an instructor no code and no copy button when the row has none', async () => {
    renderAs('instructor', row({ email: null, code: null }))
    await expand()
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

  it('shows an instructor validity, the sent marker and the code', async () => {
    renderAs('instructor', row({ email: null }))
    await expand()
    expect(screen.getByText(/^Valid until /)).toBeInTheDocument()
    expect(screen.getByText(/^Sent /)).toBeInTheDocument()
    expect(screen.getByText('ABCD-1234')).toBeInTheDocument()
  })

  it('shows Expired with the date for an expired row', async () => {
    renderAs('admin', row({ status: 'expired' }))
    await expand()
    expect(screen.getByText(/^Expired /)).toBeInTheDocument()
  })

  it('shows Voided for a voided row', async () => {
    renderAs('admin', row({ status: 'voided' }))
    await expand()
    expect(screen.getByText(/^Voided/)).toBeInTheDocument()
  })

  it.each(['finished', 'voided', 'expired'] as const)(
    'shows no sent marker for a %s row',
    async (status) => {
      renderAs('admin', row({ status }))
      await expand()
      expect(screen.queryByText(/^Sent /)).not.toBeInTheDocument()
    },
  )

  it.each(['running'] as const)('shows the sent marker for a %s row', async (status) => {
    renderAs('admin', row({ status }))
    await expand()
    expect(screen.getByText(/^Sent /)).toBeInTheDocument()
  })

  it('shows an instructor no sent marker for a voided row', async () => {
    renderAs('instructor', row({ email: null, code: null, status: 'voided' }))
    await expand()
    expect(screen.queryByText(/^Sent /)).not.toBeInTheDocument()
  })

  it('names the subject in the copy button label', async () => {
    renderAs('admin', row())
    await expand()
    expect(screen.getByRole('button', { name: /copy/i })).toHaveAccessibleName(
      'Copy code for MET, Run Candidate',
    )
  })

  it('renders the code in the admin-roster style', async () => {
    renderAs('admin', row())
    await expand()
    const code = screen.getByText('ABCD-1234')
    expect(code).toHaveClass('font-medium', 'tracking-code')
    expect(code).not.toHaveClass('font-mono')
  })
})
