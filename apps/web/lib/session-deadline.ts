/**
 * Mirrors `private.session_deadline(started_at, time_limit_seconds, extra_seconds)`:
 * started_at + (limit + COALESCE(extra, 0) + 30) seconds. Also mirrored by
 * finish_quiz_session (mig 20261004000300) and complete_overdue_exam_session
 * (mig 20261004000400). A TS check that fires sooner than SQL routes the row to the
 * orphaned banner.
 */
export const SESSION_GRACE_SECONDS = 30

/** Limit plus extension, no grace: what the student's countdown runs on. */
export function effectiveLimitSeconds(limit: number, extra = 0): number {
  return limit + extra
}

/**
 * End of the server's accept window, not an overdue test: callers decide overdue via
 * isSessionOverdue. Null for an unparseable start or a null limit.
 */
export function sessionDeadlineMs(
  startedAt: string | number,
  limit: number | null,
  extra = 0,
): number | null {
  if (limit === null) return null
  const startedMs = typeof startedAt === 'number' ? startedAt : Date.parse(startedAt)
  if (!Number.isFinite(startedMs)) return null
  return startedMs + (effectiveLimitSeconds(limit, extra) + SESSION_GRACE_SECONDS) * 1000
}

export function isSessionOverdue(startedAt: string, limit: number, extra = 0): boolean {
  if (limit <= 0) return false
  const deadline = sessionDeadlineMs(startedAt, limit, extra)
  return deadline !== null && Date.now() > deadline
}
