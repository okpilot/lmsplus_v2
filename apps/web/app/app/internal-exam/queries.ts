import { createServerSupabaseClient } from '@repo/db/server'
import { getSessionUser } from '@/lib/auth/get-session-user'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import { isSittingStatus, type SittingStatus } from '@/lib/utils/sitting-status'

// SECURITY: code values are NEVER returned from this query. Admin distributes
// codes out-of-band; student types via the redemption modal. Shape omits `code`.
export type AvailableInternalExam = {
  id: string
  subjectId: string
  subjectName: string
  subjectShort: string
  expiresAt: string
  issuedAt: string
  admitted: boolean
  sitting: {
    id: string
    scheduledAt: string
    mode: SittingMode | null
    status: SittingStatus | null
  } | null
}

export type InternalExamHistoryEntry = {
  id: string
  subjectId: string
  subjectName: string
  subjectShort: string
  startedAt: string
  endedAt: string | null
  scorePercentage: number | null
  passed: boolean | null
  voidedAt: string | null
  totalQuestions: number
  answeredCount: number
  attemptNumber: number
}

export type InternalExamQueryResult<T> = { success: boolean; data: T[] }

// Generated RETURNS TABLE types mark every column non-null; NULL still arrives at runtime.
function asString(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function asNullableString(v: unknown): string | null {
  if (v === null || v === undefined) return null
  return typeof v === 'string' ? v : null
}

/** Null, not a guess: `cancelled` would tell the student a live sitting had been called off. */
function asSittingStatus(v: unknown): SittingStatus | null {
  if (isSittingStatus(v)) return v
  console.error('[listAvailableInternalExams] unknown sitting status:', v)
  return null
}

/** Null, not a guess: naming the wrong mode would send the student to the wrong place. */
function asSittingMode(v: unknown): SittingMode | null {
  if (v === 'in_person' || v === 'remote') return v
  console.error('[listAvailableInternalExams] unknown sitting mode:', v)
  return null
}

function mapSitting(row: {
  sitting_id?: unknown
  sitting_scheduled_at?: unknown
  sitting_mode?: unknown
  sitting_status?: unknown
}): AvailableInternalExam['sitting'] {
  const id = asNullableString(row.sitting_id)
  if (id === null) return null
  return {
    id,
    scheduledAt: asString(row.sitting_scheduled_at),
    mode: asSittingMode(row.sitting_mode),
    status: asSittingStatus(row.sitting_status),
  }
}

function asNumber(v: unknown): number {
  if (v === null || v === undefined) return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function asNullableNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function asNullableBoolean(v: unknown): boolean | null {
  if (v === null || v === undefined) return null
  return typeof v === 'boolean' ? v : null
}

/**
 * Returns the current student's unconsumed, unvoided, unexpired internal-exam codes via the
 * SECURITY DEFINER RPC list_my_active_internal_exam_codes. A sitting code is listed before its
 * sitting opens, with Start disabled, and drops out once the sitting day has ended.
 * NEVER returns the code value itself — that is a privileged secret the admin
 * gives to the student out-of-band.
 */
export async function listAvailableInternalExams(): Promise<
  InternalExamQueryResult<AvailableInternalExam>
> {
  const supabase = await createServerSupabaseClient()
  const user = await getSessionUser()
  if (!user) return { success: true, data: [] }

  const { data, error } = await supabase.rpc('list_my_active_internal_exam_codes')
  if (error) {
    console.error('[listAvailableInternalExams] Query error:', error.message)
    return { success: false, data: [] }
  }

  if (!Array.isArray(data)) return { success: true, data: [] }

  return {
    success: true,
    data: data.map((row) => ({
      id: asString(row.id),
      subjectId: asString(row.subject_id),
      subjectName: asString(row.subject_name) || 'Unknown subject',
      subjectShort: asString(row.subject_short),
      expiresAt: asString(row.expires_at),
      issuedAt: asString(row.issued_at),
      admitted: row.admitted === true,
      sitting: mapSitting(row),
    })),
  }
}

/**
 * Returns the current student's internal-exam session history via the
 * SECURITY DEFINER RPC list_my_internal_exam_history. Newest first.
 * attempt_number is computed in SQL (1 = oldest attempt for that subject).
 */
export async function listMyInternalExamHistory(): Promise<
  InternalExamQueryResult<InternalExamHistoryEntry>
> {
  const supabase = await createServerSupabaseClient()
  const user = await getSessionUser()
  if (!user) return { success: true, data: [] }

  const { data, error } = await supabase.rpc('list_my_internal_exam_history')
  if (error) {
    console.error('[listMyInternalExamHistory] Query error:', error.message)
    return { success: false, data: [] }
  }

  if (!Array.isArray(data)) return { success: true, data: [] }

  return {
    success: true,
    data: data.map((row) => ({
      id: asString(row.id),
      subjectId: asString(row.subject_id),
      subjectName: asString(row.subject_name) || 'Unknown subject',
      subjectShort: asString(row.subject_short),
      startedAt: asString(row.started_at),
      endedAt: asNullableString(row.ended_at),
      scorePercentage: asNullableNumber(row.score_percentage),
      passed: asNullableBoolean(row.passed),
      voidedAt: asNullableString(row.voided_at),
      totalQuestions: asNumber(row.total_questions),
      answeredCount: asNumber(row.answered_count),
      attemptNumber: asNumber(row.attempt_number) || 1,
    })),
  }
}
