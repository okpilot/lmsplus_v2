import type { createServerSupabaseClient } from '@repo/db/server'
import { extractPassMark, extractQuestionIds, isExamOverdue } from './_overdue-helpers'

export type ActiveExamSession = {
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

type ActiveExamRow = {
  id: string
  mode: string
  subject_id: string | null
  started_at: string
  time_limit_seconds: number | null
  config: unknown
  easa_subjects: unknown
}

type RowClass =
  | { kind: 'session'; session: ActiveExamSession }
  | { kind: 'orphaned' }
  | { kind: 'expired' }
  | { kind: 'failed' }
  | { kind: 'none' }

function subjectLabels(rel: unknown): { subjectName: string; subjectCode: string } {
  const labels = { subjectName: 'Unknown subject', subjectCode: '' }
  if (typeof rel !== 'object' || rel === null) return labels
  if ('name' in rel && typeof rel.name === 'string') labels.subjectName = rel.name
  if ('short' in rel && typeof rel.short === 'string') labels.subjectCode = rel.short
  return labels
}

async function completeOverdue(supabase: SupabaseClient, sessionId: string): Promise<boolean> {
  const { error } = await supabase.rpc('complete_overdue_exam_session', {
    p_session_id: sessionId,
  })
  if (error) {
    console.error('[getActiveExamSession] Auto-complete failed:', sessionId, error.message)
  }
  return !error
}

/** Never `orphaned`: that banner offers Discard, and a VFR RT exam cannot be discarded. */
async function classifyVfrRtRow(supabase: SupabaseClient, row: ActiveExamRow): Promise<RowClass> {
  if (!isExamOverdue(row.started_at, row.time_limit_seconds ?? 0)) return { kind: 'none' }
  return { kind: (await completeOverdue(supabase, row.id)) ? 'expired' : 'failed' }
}

async function classifyMockExamRow(
  supabase: SupabaseClient,
  row: ActiveExamRow,
): Promise<RowClass> {
  const questionIds = extractQuestionIds(row.config)
  const passMark = extractPassMark(row.config)
  if (!questionIds || passMark === null) {
    const reason = !questionIds ? 'malformed questionIds' : 'malformed pass_mark'
    console.error(`[getActiveExamSession] Skipping row (${reason}):`, row.id)
    return { kind: 'orphaned' }
  }
  const timeLimitSeconds = row.time_limit_seconds ?? 0
  if (isExamOverdue(row.started_at, timeLimitSeconds)) {
    // A session that is still open has no report page, so a failure goes to the discard-only banner.
    return { kind: (await completeOverdue(supabase, row.id)) ? 'expired' : 'orphaned' }
  }
  const session = {
    sessionId: row.id,
    subjectId: row.subject_id ?? '',
    ...subjectLabels(row.easa_subjects),
    startedAt: row.started_at,
    timeLimitSeconds,
    passMark,
    questionIds,
  }
  return { kind: 'session', session }
}

/**
 * Ends an overdue exam and says in which list of `getActiveExamSession` the row belongs.
 * `none`: in no list. `failed`: the exam did not end, and the read must report a failure.
 */
export function classifyActiveExamRow(
  supabase: SupabaseClient,
  row: ActiveExamRow,
): Promise<RowClass> {
  return row.mode === 'vfr_rt_exam'
    ? classifyVfrRtRow(supabase, row)
    : classifyMockExamRow(supabase, row)
}
