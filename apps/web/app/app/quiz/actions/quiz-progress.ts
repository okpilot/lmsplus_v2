'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { INVALID_INPUT, SIGN_IN } from './progress-error-messages'
import {
  type AnswerSaveResult,
  type ProgressResult,
  toAnswerJson,
  toAnswerSaveResult,
  toProgressResult,
} from './quiz-progress-helpers'
import { ClaimInput, SaveAnswerInput, SavePositionInput } from './quiz-progress-schema'

const INVALID = { success: false, error: INVALID_INPUT } as const
const UNAUTHENTICATED = { success: false, error: SIGN_IN } as const

async function authedClient() {
  const supabase = await createServerSupabaseClient()
  return (await verifySessionUser(supabase)) ? supabase : null
}

export async function saveQuizAnswer(raw: unknown): Promise<AnswerSaveResult> {
  const parsed = SaveAnswerInput.safeParse(raw)
  if (!parsed.success) return INVALID
  const supabase = await authedClient()
  if (!supabase) return UNAUTHENTICATED
  const input = parsed.data
  const { data, error } = await supabase.rpc('save_quiz_answer', {
    p_session_id: input.sessionId,
    p_question_id: input.questionId,
    p_answer: toAnswerJson(input.answer),
    p_time_spent_ms: input.timeSpentMs,
    p_device_id: input.deviceId,
    p_seq: input.seq,
  })
  return toAnswerSaveResult(data, error, 'saveQuizAnswer')
}

export async function saveQuizPosition(raw: unknown): Promise<ProgressResult> {
  const parsed = SavePositionInput.safeParse(raw)
  if (!parsed.success) return INVALID
  const supabase = await authedClient()
  if (!supabase) return UNAUTHENTICATED
  const input = parsed.data
  const { error } = await supabase.rpc('save_quiz_position', {
    p_session_id: input.sessionId,
    p_current_index: input.currentIndex,
    p_pinned_question_ids: input.pinnedQuestionIds,
    p_device_id: input.deviceId,
    p_question_id: input.leaving?.questionId,
    p_time_spent_ms: input.leaving?.timeSpentMs,
  })
  return toProgressResult(error, 'saveQuizPosition')
}

export async function claimQuizSession(raw: unknown): Promise<ProgressResult> {
  const parsed = ClaimInput.safeParse(raw)
  if (!parsed.success) return INVALID
  const supabase = await authedClient()
  if (!supabase) return UNAUTHENTICATED
  const { error } = await supabase.rpc('claim_quiz_session', {
    p_session_id: parsed.data.sessionId,
    p_device_id: parsed.data.deviceId,
  })
  return toProgressResult(error, 'claimQuizSession')
}
