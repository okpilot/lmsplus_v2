import { adminClient } from '@repo/db/admin'
import type { createServerSupabaseClient } from '@repo/db/server'
import { fetchAllRows, toPageResult } from '@/lib/supabase-paginate'
import { fetchAllRpcRows } from '@/lib/supabase-rpc'
import { buildAnswerKeyMap } from './quiz-report-helpers'
import type { AnswerKeyEntry, AnswerRow, QuestionRow } from './report-question-builder'

// Both createServerClient (@supabase/ssr) and createClient (@supabase/supabase-js)
// return SupabaseClient<Database, 'public'> — structurally identical, so this alias
// accepts the auth (SSR) client passed in by callers (see resolve-subject-info.ts).
type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

/**
 * One session for an admin report, only from the admin's organisation and not deleted. The caller
 * checks `ended_at` itself, because callers return different results for an unfinished session.
 */
export async function fetchAdminSessionForReport<T>(opts: {
  sessionId: string
  organizationId: string
  select: string
  logPrefix: string
}): Promise<{ data: T | null; error: { message: string } | null }> {
  const { sessionId, organizationId, select, logPrefix } = opts
  const { data, error } = await adminClient
    .from('quiz_sessions')
    .select(select)
    .eq('id', sessionId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error(`${logPrefix} Session query error:`, error.message)
    return { data: null, error }
  }
  return { data: data as T | null, error: null }
}

/**
 * ALL answer rows of one session. A question can have one row per blank, slot or zone, and a
 * session can have 500 questions, so one read can pass the `max_rows` limit of PostgREST and lose
 * rows without an error. That is why this pages.
 *
 * toPageResult does two things here. With a `select` that is not a literal, supabase-js cannot type
 * the row, so a cast is needed. And its error for a page that is not an array names this table.
 */
export async function fetchSessionAnswerRows<T extends { question_id: string }>(opts: {
  sessionId: string
  select: string
  orderColumns: string[]
}): Promise<{ data: T[]; error: { message: string } | null }> {
  const { sessionId, select, orderColumns } = opts
  return fetchAllRows<T>(
    () =>
      adminClient
        .from('quiz_session_answers')
        .select('*', { count: 'exact', head: true })
        .eq('session_id', sessionId),
    async (from, to) => {
      let query = adminClient
        .from('quiz_session_answers')
        .select(select)
        .eq('session_id', sessionId)
      for (const column of orderColumns) {
        query = query.order(column, { ascending: true })
      }
      // For the cast and the check, see the comment of this function.
      const { data, error } = await query.range(from, to)
      return toPageResult<T>(data, error, 'quiz_session_answers')
    },
  )
}

/**
 * Fetch the answer rows for one report page, scoped to a session and a page's
 * worth of question ids, in first-answered order.
 */
export async function fetchPageAnswerRows(
  sessionId: string,
  pageQuestionIds: string[],
): Promise<{ data: AnswerRow[]; error: { message: string } | null }> {
  const { data, error } = await adminClient
    .from('quiz_session_answers')
    .select(
      'question_id, selected_option_id, is_correct, response_time_ms, response_text, blank_index',
    )
    .eq('session_id', sessionId)
    .in('question_id', pageQuestionIds)
    .order('answered_at', { ascending: true })
    .order('id')
  if (error) return { data: [], error }
  return { data: Array.isArray(data) ? (data as AnswerRow[]) : [], error: null }
}

/**
 * The question rows of one report page. PRECONDITION: the caller has checked that the session has
 * ended; this function does not. `options` holds no answer key: a database trigger removes
 * `correct`, and the correct option comes from get_admin_report_correct_options.
 * No `deleted_at` filter: a report keeps the questions that were deleted later (docs/security.md §15
 * (c)).
 */
export async function fetchPageQuestions(
  pageQuestionIds: string[],
): Promise<{ data: QuestionRow[]; error: { message: string } | null }> {
  const { data, error } = await adminClient
    .from('questions')
    .select(
      'id, question_text, question_number, options, explanation_text, explanation_image_url, question_image_url, question_type',
    )
    .in('id', pageQuestionIds)
  if (error) return { data: [], error }
  return { data: Array.isArray(data) ? (data as QuestionRow[]) : [], error: null }
}

/**
 * Resolve MC correct-option ids for every answered question in the session, via
 * the admin-only get_admin_report_correct_options RPC. Runs on the auth client —
 * adminClient has no auth.uid() context, and the RPC's is_admin() gate needs it.
 */
export async function fetchAdminReportCorrectOptionsMap(
  supabase: SupabaseClient,
  sessionId: string,
): Promise<{ data: Map<string, string>; error: { message: string } | null }> {
  const { data: correctData, error: rpcError } = await supabase.rpc(
    'get_admin_report_correct_options',
    { p_session_id: sessionId },
  )
  if (rpcError) return { data: new Map(), error: rpcError }
  // An empty map without an error would be a report without correct answers, so a payload that is
  // not an array is an error. No paging: one row per answered question, and a session has at most
  // 500 questions.
  const parsed = toPageResult<{ question_id: string; correct_option_id: string }>(
    correctData,
    null,
    'get_admin_report_correct_options',
  )
  if (parsed.error) return { data: new Map(), error: parsed.error }
  const correctRows = parsed.data ?? []
  const correctMap = new Map<string, string>()
  for (const row of correctRows) {
    correctMap.set(row.question_id, row.correct_option_id)
  }
  return { data: correctMap, error: null }
}

/**
 * The answer keys of the questions that are not multiple choice: one row per short answer, blank,
 * slot or zone, so the read pages past `max_rows`. No rows for a session with only multiple choice.
 * Uses the signed-in client: the RPC checks auth.uid(), which adminClient does not have.
 */
export async function fetchAdminReportAnswerKeyMap(
  supabase: SupabaseClient,
  sessionId: string,
): Promise<{ data: Map<string, AnswerKeyEntry>; error: { message: string } | null }> {
  const { data: answerKeyRows, error: keyError } = await fetchAllRpcRows({
    supabase,
    fn: 'get_admin_report_answer_keys',
    args: { p_session_id: sessionId },
    orderColumns: ['question_id', 'blank_index'],
  })
  if (keyError) return { data: new Map(), error: keyError }
  return { data: buildAnswerKeyMap(answerKeyRows), error: null }
}
