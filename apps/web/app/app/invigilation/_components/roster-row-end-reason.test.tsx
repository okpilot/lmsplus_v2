import { render, screen, within } from '@testing-library/react'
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

function row(over: Record<string, unknown> = {}): RosterRow {
  return {
    entryId: 'e-1',
    name: 'Run Candidate',
    subjectShort: 'MET',
    status: 'voided_attempt',
    sessionId: 's-1',
    startedAtMs: null,
    totalQuestions: 40,
    answeredCount: 12,
    timeLimitSeconds: null,
    lastActivity: null,
    score: null,
    passed: null,
    admittedAt: null,
    noteCount: 0,
    endReason: null,
    endReasonText: null,
    extraSeconds: 0,
    endActor: null,
    ...over,
  } as RosterRow
}

const renderRow = (over: Record<string, unknown>) =>
  render(
    <RosterTable
      rows={[row(over)]}
      totalCount={1}
      birthDates={null}
      admit={{ status: 'open', mode: 'in_person' }}
      viewer={{ userId: 'u-1', role: 'instructor' }}
      sittingId="sit-1"
    />,
  )

const tr = () => screen.getByText('Run Candidate').closest('tr') as HTMLElement

describe('roster StatusCell end reason (AC 6)', () => {
  it('labels an invigilator misconduct end "Ended by invigilator", never Voided, Result em dash', () => {
    renderRow({
      endReason: 'misconduct',
      endReasonText: 'x',
      endActor: 'invigilator',
      score: 80,
      passed: true,
    })
    expect(within(tr()).getByText('Ended by invigilator')).toBeInTheDocument()
    expect(tr().textContent).not.toMatch(/voided/i)
    expect(within(tr()).getAllByText('—')).toHaveLength(2)
    expect(tr().textContent).not.toMatch(/\d+%|passed|failed/i)
  })

  it('labels an admin misconduct end "Ended by administrator", never Voided or invigilator', () => {
    renderRow({
      endReason: 'misconduct',
      endReasonText: 'x',
      endActor: 'admin',
      score: 80,
      passed: true,
    })
    expect(within(tr()).getByText('Ended by administrator')).toBeInTheDocument()
    expect(tr().textContent).not.toMatch(/voided/i)
    expect(tr().textContent).not.toMatch(/invigilator/i)
    expect(within(tr()).getAllByText('—')).toHaveLength(2)
    expect(tr().textContent).not.toMatch(/\d+%|passed|failed/i)
  })

  it.each(['admin', 'invigilator'])(
    'labels a technical end by %s "Voided · technical"',
    (endActor) => {
      renderRow({ endReason: 'technical', endReasonText: 'x', endActor })
      expect(within(tr()).getByText('Voided · technical')).toBeInTheDocument()
      expect(within(tr()).queryByText(/Ended by/)).toBeNull()
    },
  )

  it('labels a voided attempt without endReason "Attempt voided"', () => {
    renderRow({})
    expect(within(tr()).getByText('Attempt voided')).toBeInTheDocument()
  })
})

describe('roster expanded detail end reason (AC 7)', () => {
  const expand = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: /details for Run Candidate/i }))

  it('shows "End reason: Misconduct — <text>"', async () => {
    const user = userEvent.setup()
    renderRow({ endReason: 'misconduct', endReasonText: 'Phone out' })
    await expand(user)
    expect(screen.getByText('End reason: Misconduct — Phone out')).toBeInTheDocument()
  })

  it('shows the technical kind label', async () => {
    const user = userEvent.setup()
    renderRow({ endReason: 'technical', endReasonText: 'Power cut' })
    await expand(user)
    expect(screen.getByText('End reason: Technical or medical — Power cut')).toBeInTheDocument()
  })

  it('renders the text as text, not HTML', async () => {
    const user = userEvent.setup()
    const { container } = renderRow({ endReason: 'misconduct', endReasonText: '<b>x</b>' })
    await expand(user)
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByText(/<b>x<\/b>/)).toBeInTheDocument()
  })

  it('shows no end-reason detail without endReason', async () => {
    const user = userEvent.setup()
    renderRow({})
    await expand(user)
    expect(screen.queryByText(/End reason:/)).toBeNull()
  })
})
