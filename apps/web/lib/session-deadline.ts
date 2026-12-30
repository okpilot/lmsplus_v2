/**
 * Mirrors `private.session_deadline(started_at, time_limit_seconds, extra_seconds)`
 * (`grep -rln session_deadline supabase/migrations`): started_at + (limit + extra + 30) s.
 * A TS check that fires sooner than SQL makes the ending fail; the caller decides what the page shows.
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

type SessionTimes = { startedAt: string; limit: number; extra?: number }

/** `now` is the time of the server in ms. */
export function isSessionOverdue({ startedAt, limit, extra }: SessionTimes, now: number): boolean {
  if (limit <= 0) return false
  const deadline = sessionDeadlineMs(startedAt, limit, extra)
  return deadline !== null && now > deadline
}
