import { render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const timer = vi.hoisted(() => vi.fn())
const mounted = vi.hoisted(() => vi.fn())
vi.mock('../../quiz/_components/exam-countdown-timer', () => ({
  ExamCountdownTimer: (p: Record<string, unknown>) => {
    timer(p)
    // biome-ignore lint/correctness/useHookAtTopLevel: test mock
    useEffect(() => mounted(), [])
    return <span data-testid="timer" />
  },
}))
vi.mock('../actions/extend-attempt', () => ({ extendAttempt: vi.fn() }))
vi.mock('../actions/end-attempt', () => ({ endAttempt: vi.fn() }))
vi.mock('../actions/admit-entry', () => ({ admitEntry: vi.fn() }))
vi.mock('../actions/add-attempt-note', () => ({ addAttemptNote: vi.fn() }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: vi.fn() }))
vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: vi.fn() }))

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

function renderTable(r: RosterRow) {
  return render(
    <RosterTable
      rows={[r]}
      totalCount={1}
      birthDates={null}
      admit={{ status: 'open', mode: 'in_person' }}
      viewer={{ userId: 'u-1', role: 'instructor' }}
      sittingId="sit-1"
    />,
  )
}

beforeEach(() => {
  timer.mockClear()
  mounted.mockClear()
})

describe('Roster Time left with extra time (AC 7)', () => {
  it('passes extraSeconds and the staff caption variant to the countdown timer', () => {
    renderTable(row({ extraSeconds: 600 }))
    expect(timer).toHaveBeenCalledWith(
      expect.objectContaining({ extraSeconds: 600, extraCaption: 'staff' }),
    )
  })

  it('remounts the timer when extraSeconds changes (key includes it)', () => {
    const { rerender } = renderTable(row())
    expect(mounted).toHaveBeenCalledTimes(1)
    rerender(
      <RosterTable
        rows={[row({ extraSeconds: 300 })]}
        totalCount={1}
        birthDates={null}
        admit={{ status: 'open', mode: 'in_person' }}
        viewer={{ userId: 'u-1', role: 'instructor' }}
        sittingId="sit-1"
      />,
    )
    expect(mounted).toHaveBeenCalledTimes(2)
    expect(screen.getAllByTestId('timer')).toHaveLength(1)
  })
})
