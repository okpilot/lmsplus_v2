import type { createServerSupabaseClient } from '@repo/db/server'
import {
  extractPassMark,
  extractQuestionIds,
  isExamOverdue,
  MAX_ACTIVE_EXAM_SESSIONS,
} from '@/app/app/quiz/actions/_overdue-helpers'

export type ActiveInternalExamSession = {
  sessionId: string
  subjectId: string
  subjectName: string
  subjectCode: string
  startedAt: string
  timeLimitSeconds: number
  passMark: number
  questionIds: string[]
}

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

export const AUTO_COMPLETE_FAILED = 'auto-complete failed'
export const FETCH_FAILED = 'Failed to fetch active internal exam sessions.'

const COLUMNS =
  'id, subject_id, started_at, time_limit_seconds, extra_seconds, config, easa_subjects(name, short)'

export type ActiveRow = {
  id: string
  subject_id: string | null
  started_at: string
  time_limit_seconds: number | null
  extra_seconds: number
  config: unknown
  easa_subjects: unknown
}

export type RowClass =
  | { kind: 'session'; session: ActiveInternalExamSession }
  | { kind: 'orphaned'; reason: string }
  | { kind: 'expired' }

type Valid = { questionIds: string[]; passMark: number; timeLimitSeconds: number }

/** Org of the signed-in user: `null` = no live user row, `Error` = lookup failed. */
export async function loadOrgId(
  supabase: SupabaseClient,
  userId: string,
): Promise<string | null | Error> {
  const { data, error } = await supabase
    .from('users')
    .select('organization_id')
    .eq('id', userId)
    .is('deleted_at', null)
    .maybeSingle()
  if (!error && !data) return null
  if (error || !data?.organization_id) {
    console.error('[getActiveInternalExamSession] User lookup error:', error?.message)
    return new Error(FETCH_FAILED)
  }
  return data.organization_id as string
}

// A row whose limit or started_at cannot be evaluated is quarantined: internal exam mode has no
// discard path, so a stranded row would lock the student into a non-expiring official attempt.
function validateRow(row: ActiveRow): Valid | string {
  const questionIds = extractQuestionIds(row.config)
  const passMark = extractPassMark(row.config)
  if (!questionIds) return 'malformed questionIds'
  if (passMark === null) return 'malformed pass_mark'
  const limit = row.time_limit_seconds
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit <= 0) {
    return 'invalid time_limit_seconds'
  }
  if (typeof row.started_at !== 'string' || Number.isNaN(Date.parse(row.started_at))) {
    return 'invalid started_at'
  }
  return { questionIds, passMark, timeLimitSeconds: limit }
}

const NOT_OVERDUE_MESSAGE = 'session is not overdue'

// A refusal "session is not overdue" means the row was read before an extension committed: re-read once
// and reclassify. No second RPC; a still-overdue or unreadable row falls to orphaned.
async function rereadAfterNotOverdue(supabase: SupabaseClient, row: ActiveRow): Promise<RowClass> {
  const orphaned: RowClass = { kind: 'orphaned', reason: AUTO_COMPLETE_FAILED }
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select(`${COLUMNS}, ended_at`)
    .eq('id', row.id)
    .eq('mode', 'internal_exam')
    .is('deleted_at', null)
    .maybeSingle()
  if (error) return orphaned
  if (!data || data.ended_at) return { kind: 'expired' }
  const fresh = data as unknown as ActiveRow
  const valid = validateRow(fresh)
  if (typeof valid === 'string') return orphaned
  if (isExamOverdue(fresh.started_at, valid.timeLimitSeconds, fresh.extra_seconds)) return orphaned
  return { kind: 'session', session: toActiveSession(fresh, valid) }
}

// Auto-complete failed: orphaned, so the discard-only banner handles it.
async function settleOverdue(supabase: SupabaseClient, row: ActiveRow): Promise<RowClass> {
  const { error } = await supabase.rpc('complete_overdue_exam_session', { p_session_id: row.id })
  if (!error) return { kind: 'expired' }
  const outcome: RowClass = error.message.includes(NOT_OVERDUE_MESSAGE)
    ? await rereadAfterNotOverdue(supabase, row)
    : { kind: 'orphaned', reason: AUTO_COMPLETE_FAILED }
  if (outcome.kind === 'orphaned') {
    console.error('[getActiveInternalExamSession] Auto-complete failed:', row.id, error.message)
  }
  return outcome
}

function toActiveSession(row: ActiveRow, valid: Valid): ActiveInternalExamSession {
  const rel = row.easa_subjects as { name?: unknown; short?: unknown } | null
  return {
    sessionId: row.id,
    subjectId: row.subject_id ?? '',
    subjectName: typeof rel?.name === 'string' ? rel.name : 'Unknown subject',
    subjectCode: typeof rel?.short === 'string' ? rel.short : '',
    startedAt: row.started_at,
    ...valid,
  }
}

export async function classifyActiveRow(
  supabase: SupabaseClient,
  row: ActiveRow,
): Promise<RowClass> {
  const valid = validateRow(row)
  if (typeof valid === 'string') return { kind: 'orphaned', reason: valid }
  if (isExamOverdue(row.started_at, valid.timeLimitSeconds, row.extra_seconds)) {
    return settleOverdue(supabase, row)
  }
  return { kind: 'session', session: toActiveSession(row, valid) }
}

/** The student's open internal-exam rows, newest first; `Error` = query failed. */
export async function loadActiveRows(
  supabase: SupabaseClient,
  userId: string,
  orgId: string,
): Promise<ActiveRow[] | Error> {
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select(COLUMNS)
    .eq('student_id', userId)
    .eq('organization_id', orgId)
    .is('ended_at', null)
    .is('deleted_at', null)
    .eq('mode', 'internal_exam')
    .order('started_at', { ascending: false })
    // Deliberate bound; see MAX_ACTIVE_EXAM_SESSIONS.
    .limit(MAX_ACTIVE_EXAM_SESSIONS)
  if (error) {
    console.error('[getActiveInternalExamSession] Query error:', error.message)
    return new Error(FETCH_FAILED)
  }
  return data ?? []
}

export async function classifyRows(supabase: SupabaseClient, rows: ActiveRow[]) {
  const sessions: ActiveInternalExamSession[] = []
  const orphanedSessionIds: string[] = []
  const expiredSessionIds: string[] = []
  for (const row of rows) {
    const c = await classifyActiveRow(supabase, row)
    if (c.kind === 'session') sessions.push(c.session)
    else if (c.kind === 'expired') expiredSessionIds.push(row.id)
    else {
      if (c.reason !== AUTO_COMPLETE_FAILED) {
        console.error(`[getActiveInternalExamSession] Skipping row (${c.reason}):`, row.id)
      }
      orphanedSessionIds.push(row.id)
    }
  }
  return { sessions, orphanedSessionIds, expiredSessionIds }
}
