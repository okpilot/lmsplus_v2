import type { createServerSupabaseClient } from '@repo/db/server'
import { fetchAllRpcRows } from '@/lib/supabase-rpc'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

export function selectPageAnswers(
  supabase: SupabaseClient,
  sessionId: string,
  questionIds: string[],
) {
  return supabase
    .from('quiz_session_answers')
    .select(
      'question_id, selected_option_id, is_correct, response_time_ms, response_text, blank_index',
    )
    .eq('session_id', sessionId)
    .in('question_id', questionIds)
    .order('answered_at', { ascending: true })
    .order('id')
}

// PRECONDITION: the caller has passed the owner and ended_at check of loadReportSession; without it
// this read would show the options during a session.
// `options` holds no answer key: a database trigger removes `correct`. The correct option comes
// from get_report_correct_options, and the explanations from get_report_explanations.
// No deleted_at filter: the RLS policy tenant_isolation already hides deleted questions. The report
// then lists such a question without text and options, as not answered.
export function selectPageQuestions(supabase: SupabaseClient, questionIds: string[]) {
  return supabase
    .from('questions')
    .select('id, question_text, question_number, options, question_image_url, question_type')
    .in('id', questionIds)
}

// Both explanation columns of every answered question in the session (one row per question).
// The RPC refuses while the caller has a live internal exam (live_exam_in_progress).
export function fetchExplanations(supabase: SupabaseClient, sessionId: string) {
  return supabase.rpc('get_report_explanations', { p_session_id: sessionId })
}

// Answer keys of the questions that are not multiple choice: one row per short answer, blank, slot
// or zone. No rows for a session with only multiple choice. One session can pass the `max_rows`
// limit of PostgREST, so fetchAllRpcRows pages.
export function fetchAnswerKeys(supabase: SupabaseClient, sessionId: string) {
  return fetchAllRpcRows({
    supabase,
    fn: 'get_report_answer_keys',
    args: { p_session_id: sessionId },
    orderColumns: ['question_id', 'blank_index'],
  })
}
