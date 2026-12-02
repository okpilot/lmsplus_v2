import { toEndActor, toEndReason } from '@/lib/utils/ended-label'
import type { InternalExamAttemptRow, InternalExamCodeRow, InternalExamCodeStatus } from './types'

export type CodeRowRaw = {
  id: string
  code: string
  subject_id: string
  student_id: string
  issued_by: string
  issued_at: string
  expires_at: string
  consumed_at: string | null
  consumed_session_id: string | null
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
  emailed_at: string | null
  easa_subjects: { name: string | null } | null
  users: { full_name: string | null; email: string | null } | null
  quiz_sessions: { ended_at: string | null; deleted_at: string | null } | null
  sitting_entry_id: string | null
  exam_sitting_entries: { sitting_id: string; exam_sittings: { status: string } | null } | null
}

export type AttemptRowRaw = {
  id: string
  student_id: string
  subject_id: string | null
  started_at: string
  ended_at: string | null
  total_questions: number | null
  correct_count: number | null
  score_percentage: number | string | null
  passed: boolean | null
  voided_at: string | null
  end_reason?: string | null
  end_actor?: string | null
  easa_subjects: { name: string | null } | null
  users: { full_name: string | null; email: string | null } | null
  internal_exam_codes:
    | {
        void_reason: string | null
        exam_sitting_entries?: {
          sitting_id: string
          exam_sittings: { scheduled_at: string } | null
        } | null
      }[]
    | null
}

function deriveStatus(
  row: {
    consumed_at: string | null
    voided_at: string | null
    expires_at: string
    exam_sitting_entries: CodeRowRaw['exam_sitting_entries']
  },
  nowMs: number,
): InternalExamCodeStatus {
  if (row.voided_at) return 'voided'
  if (row.consumed_at) return 'consumed'
  if (new Date(row.expires_at).getTime() <= nowMs) return 'expired'
  if (row.exam_sitting_entries?.exam_sittings?.status === 'scheduled') return 'waiting'
  return 'active'
}

/**
 * `nowMs` is the query-scoped instant (from `listInternalExamCodes`'s `nowIso`), passed in
 * so the derived `status` uses the SAME clock as the `active`/`expired` SQL filters — re-reading
 * `Date.now()` here could classify a code expiring mid-fetch differently than the query did.
 */
export function mapCodeRow(r: CodeRowRaw, nowMs: number): InternalExamCodeRow {
  return {
    id: r.id,
    code: r.code,
    subjectId: r.subject_id,
    subjectName: r.easa_subjects?.name ?? '',
    studentId: r.student_id,
    studentName: r.users?.full_name ?? '',
    studentEmail: r.users?.email ?? '',
    issuedBy: r.issued_by,
    issuedAt: r.issued_at,
    expiresAt: r.expires_at,
    consumedAt: r.consumed_at,
    consumedSessionId: r.consumed_session_id,
    voidedAt: r.voided_at,
    voidedBy: r.voided_by,
    voidReason: r.void_reason,
    emailedAt: r.emailed_at,
    status: deriveStatus(r, nowMs),
    sessionEndedAt: r.quiz_sessions?.ended_at ?? null,
    sessionDeletedAt: r.quiz_sessions?.deleted_at ?? null,
    sittingId: r.exam_sitting_entries?.sitting_id ?? null,
    sittingEntryId: r.sitting_entry_id,
  }
}

export function mapAttemptRow(r: AttemptRowRaw, answeredItems: number): InternalExamAttemptRow {
  // consumed_session_id has no UNIQUE: take the first code that carries a sitting entry.
  const entry = r.internal_exam_codes?.find((c) => c.exam_sitting_entries)?.exam_sitting_entries
  return {
    sessionId: r.id,
    studentId: r.student_id,
    studentName: r.users?.full_name ?? '',
    studentEmail: r.users?.email ?? '',
    // quiz_sessions.subject_id is nullable — preserve null rather than fabricating an
    // empty-string ID, which would read as a real-but-broken subject downstream.
    subjectId: r.subject_id,
    subjectName: r.easa_subjects?.name ?? '',
    startedAt: r.started_at,
    endedAt: r.ended_at,
    totalQuestions: r.total_questions,
    correctCount: r.correct_count,
    answeredItems,
    scorePercentage: r.score_percentage != null ? Number(r.score_percentage) : null,
    passed: r.passed,
    voidedAt: r.voided_at,
    endReason: toEndReason(r.end_reason),
    endActor: toEndActor(r.end_actor),
    voidReason: r.internal_exam_codes?.[0]?.void_reason ?? null,
    sittingId: entry?.sitting_id ?? null,
    sittingAt: entry?.exam_sittings?.scheduled_at ?? null,
  }
}
