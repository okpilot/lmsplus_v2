import type { createServerSupabaseClient } from '@repo/db/server'
import { fetchAllRpcRows } from '@/lib/supabase-rpc'
import { SECTION_FAILED_MESSAGE } from './section-failed-message'
import type { GdprExportPayload } from './types'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>
type VoidedAnswer = NonNullable<GdprExportPayload['voided_exam_answers']>[number]

const VOIDED_ANSWERS_NOTE =
  'One or more of your exam attempts are voided, for example because of misconduct or a technical problem. Their results are not listed. voided_exam_answers is the section for the graded answers of your voided attempts, without right or wrong. quiz_progress is the section for the answers that you saved during an attempt, also during a voided attempt. An event with such a result is not listed in audit_events. Your training organisation can give you the rest.'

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
 * Adds the caller's own graded answers of voided exam attempts to the caller's own export, without the
 * result of each answer (R-ASSESS-04). An export with a voided attempt or its answers gets the note.
 * A failed read adds a warning and an empty section.
 */
export async function addOwnVoidedAnswers(
  supabase: SupabaseClient,
  payload: GdprExportPayload,
): Promise<GdprExportPayload> {
  const { answers, error } = await fetchOwnVoidedAnswers(supabase)
  const hasVoidedAttempt = payload.quiz_sessions.some((s) => s.voided_at !== null)
  const notes = [VOIDED_ANSWERS_NOTE]
  if (error) {
    console.error('[addOwnVoidedAnswers] get_own_voided_answers failed:', error.message)
    const warning = { section: 'voided_exam_answers', message: SECTION_FAILED_MESSAGE }
    return {
      ...payload,
      voided_exam_answers: [],
      warnings: [...payload.warnings, warning],
      ...(hasVoidedAttempt && { notes }),
    }
  }
  if (answers.length === 0 && !hasVoidedAttempt) return payload
  return { ...payload, voided_exam_answers: answers, notes }
}
