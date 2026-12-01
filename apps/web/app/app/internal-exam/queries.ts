import { createServerSupabaseClient } from '@repo/db/server'
import { getSessionUser } from '@/lib/auth/get-session-user'
import { type EndActor, type EndReason, toEndActor, toEndReason } from '@/lib/utils/ended-label'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import { asNullableString, asSittingStatus, asString } from './_utils/coerce-row'

export type ExamBriefing = { totalQuestions: number; timeLimitSeconds: number; passMark: number }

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
    permittedMaterials: string | null
  } | null
  briefing: ExamBriefing | null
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
  attemptNumber: number | null
  endReason: EndReason | null
  endActor: EndActor | null
}

export type InternalExamQueryResult<T> = { success: boolean; data: T[] }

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
  permitted_materials?: unknown
}): AvailableInternalExam['sitting'] {
  const id = asNullableString(row.sitting_id)
  if (id === null) return null
  return {
    id,
    scheduledAt: asString(row.sitting_scheduled_at),
    mode: asSittingMode(row.sitting_mode),
    status: asSittingStatus(row.sitting_status),
    permittedMaterials: asNullableString(row.permitted_materials),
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

type ServerSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>

function toBriefing(row: {
  total_questions?: unknown
  time_limit_seconds?: unknown
  pass_mark?: unknown
}): ExamBriefing | null {
  const totalQuestions = asNullableNumber(row.total_questions)
  const timeLimitSeconds = asNullableNumber(row.time_limit_seconds)
  const passMark = asNullableNumber(row.pass_mark)
  if (totalQuestions === null || timeLimitSeconds === null || passMark === null) return null
  return { totalQuestions, timeLimitSeconds, passMark }
}

/** RLS limits the read to enabled configs of enrolled subjects; a missing row means no briefing. */
async function loadBriefings(
  supabase: ServerSupabase,
  subjectIds: string[],
): Promise<Map<string, ExamBriefing>> {
  const out = new Map<string, ExamBriefing>()
  if (subjectIds.length === 0) return out
  const { data, error } = await supabase
    .from('exam_configs')
    .select('subject_id,total_questions,time_limit_seconds,pass_mark')
    .in('subject_id', [...new Set(subjectIds)])
    .eq('enabled', true)
    .is('deleted_at', null)
  if (error) {
    console.error('[listAvailableInternalExams] exam_configs error:', error.message)
    return out
  }
  for (const row of data ?? []) {
    const briefing = toBriefing(row)
    if (briefing) out.set(asString(row.subject_id), briefing)
  }
  return out
}

type AvailableRpcRow = {
  id?: unknown
  subject_id?: unknown
  subject_name?: unknown
  subject_short?: unknown
  expires_at?: unknown
  issued_at?: unknown
  admitted?: unknown
  sitting_id?: unknown
  sitting_scheduled_at?: unknown
  sitting_mode?: unknown
  sitting_status?: unknown
  permitted_materials?: unknown
}

function toAvailableRow(
  row: AvailableRpcRow,
  briefings: Map<string, ExamBriefing>,
): AvailableInternalExam {
  return {
    id: asString(row.id),
    subjectId: asString(row.subject_id),
    subjectName: asString(row.subject_name) || 'Unknown subject',
    subjectShort: asString(row.subject_short),
    expiresAt: asString(row.expires_at),
    issuedAt: asString(row.issued_at),
    admitted: row.admitted === true,
    sitting: mapSitting(row),
    briefing:
      asNullableString(row.sitting_id) === null
        ? null
        : (briefings.get(asString(row.subject_id)) ?? null),
  }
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

  const sittingRows = data.filter((row) => asNullableString(row.sitting_id) !== null)
  const briefings = await loadBriefings(
    supabase,
    sittingRows.map((row) => asString(row.subject_id)),
  )

  return { success: true, data: data.map((row) => toAvailableRow(row, briefings)) }
}

/**
 * Returns the current student's internal-exam session history via the
 * SECURITY DEFINER RPC list_my_internal_exam_history. Newest first.
 * attempt_number is computed in SQL over counted attempts (1 = oldest); NULL when the attempt's consumed code is voided (e.g. technical end). A misconduct end keeps its number.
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
      attemptNumber: row.attempt_number == null ? null : asNumber(row.attempt_number),
      endReason: toEndReason(row.end_reason),
      endActor: toEndActor(row.end_actor),
    })),
  }
}
