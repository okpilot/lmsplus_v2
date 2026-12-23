import type { RosterRow } from '../queries'

/** A RosterRow with every field defaulted; tests override what they assert on. */
export function rosterRow(over: Partial<RosterRow> = {}): RosterRow {
  return {
    entryId: 'e-1',
    userId: 'u-1',
    name: 'Bea Candidate',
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
    email: null,
    code: null,
    codeExpiresAt: null,
    codeEmailedAt: null,
    extraSeconds: 0,
    ...over,
  }
}
