import { isSessionOverdue } from '@/lib/session-deadline'

// A student has at most one active session (uq_one_active_session_per_student). This limit only
// makes the bound of the read explicit.
export const MAX_ACTIVE_EXAM_SESSIONS = 50

export function extractQuestionIds(config: unknown): string[] | null {
  if (typeof config !== 'object' || config === null) return null
  const ids = (config as Record<string, unknown>).question_ids
  if (!Array.isArray(ids) || ids.length === 0) return null
  if (ids.some((id) => typeof id !== 'string' || id.length === 0)) return null
  return ids as string[]
}

// The same range as the CHECK on exam_configs.pass_mark.
export function extractPassMark(config: unknown): number | null {
  if (typeof config !== 'object' || config === null) return null
  const pm = (config as Record<string, unknown>).pass_mark
  if (typeof pm !== 'number' || !Number.isInteger(pm) || pm <= 0 || pm > 100) return null
  return pm
}

export function isExamOverdue(
  startedAt: string,
  timeLimitSeconds: number,
  extraSeconds = 0,
): boolean {
  return isSessionOverdue({ startedAt, limit: timeLimitSeconds, extra: extraSeconds }, Date.now())
}
