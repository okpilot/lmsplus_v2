// No 'use server': it would publish gradeAnswer as an endpoint, and gradeAnswer returns the answer key.
import type { createServerSupabaseClient } from '@repo/db/server'
import type { CheckAnswerResult } from '../types'
import { mapProgressRpcError } from './progress-error-messages'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

/** The RPC is the guard: an own, active practice session that contains the question. */
export async function gradeAnswer(
  supabase: SupabaseClient,
  opts: {
    questionId: string
    selectedOptionId: string
    sessionId: string
    deviceId?: string
    timeSpentMs?: number
  },
): Promise<CheckAnswerResult> {
  const { data, error } = await supabase.rpc('check_quiz_answer', {
    p_question_id: opts.questionId,
    p_selected_option_id: opts.selectedOptionId,
    p_session_id: opts.sessionId,
    p_device_id: opts.deviceId,
    p_time_spent_ms: opts.timeSpentMs,
  })

  if (error || !isCheckAnswerRpcResult(data)) {
    console.error('[checkAnswer] RPC error:', error?.message ?? 'malformed RPC result', {
      questionId: opts.questionId,
      sessionId: opts.sessionId,
    })
    return { success: false, error: mapProgressRpcError(error?.message, 'Could not check answer') }
  }

  return {
    success: true,
    isCorrect: data.is_correct,
    correctOptionId: data.correct_option_id,
    explanationText: data.explanation_text,
    explanationImageUrl: data.explanation_image_url,
  }
}

type CheckAnswerRpcResult = {
  is_correct: boolean
  correct_option_id: string
  explanation_text: string | null
  explanation_image_url: string | null
}

function isCheckAnswerRpcResult(value: unknown): value is CheckAnswerRpcResult {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.is_correct === 'boolean' &&
    typeof v.correct_option_id === 'string' &&
    (v.explanation_text === null || typeof v.explanation_text === 'string') &&
    (v.explanation_image_url === null || typeof v.explanation_image_url === 'string')
  )
}
