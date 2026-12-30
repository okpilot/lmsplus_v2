import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../actions/extend-attempt', () => ({ extendAttempt: vi.fn() }))
vi.mock('../actions/end-attempt', () => ({ endAttempt: vi.fn() }))
vi.mock('../actions/admit-entry', () => ({ admitEntry: vi.fn() }))
vi.mock('../actions/add-attempt-note', () => ({ addAttemptNote: vi.fn() }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: vi.fn() }))
vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: vi.fn() }))

import { startServerClock } from '@/lib/server-clock.testkit'
import type { RosterRow } from '../queries'
import { RosterTable } from './roster-table'

const row: RosterRow = {
  entryId: 'e-1',
  userId: 'u-1',
  name: 'Run Candidate',
  subjectShort: 'MET',
  status: 'running',
  sessionId: 's-1',
  startedAtMs: Date.now(),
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
  extraSeconds: 600,
}

describe('roster time-left cell (F1)', () => {
  beforeEach(() => startServerClock())
  afterEach(() => vi.unstubAllGlobals())

  it('stacks the clock and "+10 min granted" in a flex-col wrapper', () => {
    render(
      <RosterTable
        rows={[row]}
        totalCount={1}
        birthDates={null}
        admit={{ status: 'open', mode: 'in_person' }}
        viewer={{ userId: 'u-1', role: 'instructor' }}
        sittingId="sit-1"
      />,
    )
    const caption = screen.getByText('+10 min granted')
    const wrapper = caption.parentElement as HTMLElement
    expect(wrapper.className).toContain('flex-col')
    const clock = Array.from(wrapper.children).find((c) =>
      /^\d{1,2}:\d{2}/.test(c.textContent ?? ''),
    )
    expect(clock).toBeDefined()
    expect(clock).not.toBe(caption)
  })
})
