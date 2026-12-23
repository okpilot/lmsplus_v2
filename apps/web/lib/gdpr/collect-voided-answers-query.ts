import type { createServerSupabaseClient } from '@repo/db/server'
import { fetchAllRpcRows } from '@/lib/supabase-rpc'
import { SECTION_FAILED_MESSAGE } from './section-failed-message'
import type { GdprExportPayload } from './types'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>
type VoidedAnswer = NonNullable<GdprExportPayload['voided_exam_answers']>[number]

const VOIDED_ANSWERS_NOTE =
  'Your answers in a cancelled exam are listed under voided_exam_answers without the result of each answer. Your training organisation can give you the rest.'

async function fetchOwnVoidedAnswers(supabase: SupabaseClient) {
  const { data, error } = await fetchAllRpcRows({
    supabase,
    fn: 'get_own_voided_answers',
    orderColumns: ['source', 'row_id'],
  })
  const answers = data.map(
    (row): VoidedAnswer => ({
      source: row.source,
      session_id: row.session_id,
      question_id: row.question_id,
      selected_option_id: row.selected_option_id,
      response_text: row.response_text,
      blank_index: row.blank_index,
      response_time_ms: row.response_time_ms,
      answered_at: row.answered_at,
    }),
  )
  return { answers, error }
}

/**
 * Adds the caller's own answers of voided exam attempts to the caller's own export, without the
 * result of each answer (R-ASSESS-04). A failed read adds a warning and an empty section.
 */
export async function addOwnVoidedAnswers(
  supabase: SupabaseClient,
  payload: GdprExportPayload,
): Promise<GdprExportPayload> {
  const { answers, error } = await fetchOwnVoidedAnswers(supabase)
  if (error) {
    console.error('[addOwnVoidedAnswers] get_own_voided_answers failed:', error.message)
    const warning = { section: 'voided_exam_answers', message: SECTION_FAILED_MESSAGE }
    return { ...payload, voided_exam_answers: [], warnings: [...payload.warnings, warning] }
  }
  if (answers.length === 0) return payload
  return { ...payload, voided_exam_answers: answers, notes: [VOIDED_ANSWERS_NOTE] }
}
