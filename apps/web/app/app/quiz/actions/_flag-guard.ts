import type { createServerSupabaseClient } from '@repo/db/server'
import { isSignInEnded } from '@/lib/auth/sign-in-ended'
import { resolveZeroRowWrite } from './_caller-active'
import { mapProgressRpcError, NOT_ACTIVE, SIGN_IN } from './progress-error-messages'

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

type FlagResult = { success: true; flagged: boolean } | { success: false; error: string }

/** The text for the user when a read is refused for an ended sign-in. */
const refusalOf = (error: { message: string; code?: string }) =>
  isSignInEnded(error) ? SIGN_IN : undefined

/** A student has at most one active session, so an active internal exam is the one that runs. */
export async function findActiveInternalExamSession(
  supabase: ServerSupabaseClient,
  userId: string,
): Promise<{ active: boolean; dbError: boolean; refusal?: string }> {
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select('id')
    .eq('student_id', userId)
    .eq('mode', 'internal_exam')
    .is('ended_at', null)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('[toggleFlag] active-exam guard error:', error.message)
    return { active: false, dbError: true, refusal: refusalOf(error) }
  }
  return { active: data !== null, dbError: false }
}

export async function lookupActiveFlag(
  supabase: ServerSupabaseClient,
  userId: string,
  questionId: string,
): Promise<{ flagged: boolean } | { error: true; refusal?: string }> {
  const { data: existing, error: lookupError } = await supabase
    .from('active_flagged_questions')
    .select('student_id')
    .eq('student_id', userId)
    .eq('question_id', questionId)
    .maybeSingle()

  if (lookupError) {
    console.error('[toggleFlag] Lookup error:', lookupError.message)
    return { error: true, refusal: refusalOf(lookupError) }
  }
  return { flagged: Boolean(existing) }
}

function unflagZeroRowResult(supabase: ServerSupabaseClient, userId: string) {
  return resolveZeroRowWrite<FlagResult, FlagResult>(supabase, {
    userId,
    tag: 'toggleFlag',
    whenActive: { success: true, flagged: false },
    whenInactive: { success: false, error: NOT_ACTIVE },
    whenError: { success: false, error: 'Failed to unflag' },
  })
}

export async function unflagQuestion(
  supabase: ServerSupabaseClient,
  userId: string,
  questionId: string,
): Promise<FlagResult> {
  // Atomic: only matches active (non-deleted) flags, safe against concurrent toggle
  const { data, error } = await supabase
    .from('flagged_questions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('student_id', userId)
    .eq('question_id', questionId)
    .is('deleted_at', null)
    .select('student_id')
  if (error) {
    console.error('[toggleFlag] Unflag error:', error.message)
    return { success: false, error: mapProgressRpcError(error.message, 'Failed to unflag') }
  }
  // Zero rows: unflagged concurrently, or RLS refused a deactivated caller.
  if (!data?.length) {
    return unflagZeroRowResult(supabase, userId)
  }
  return { success: true, flagged: false }
}

export async function flagQuestion(
  supabase: ServerSupabaseClient,
  userId: string,
  questionId: string,
): Promise<FlagResult> {
  const { error } = await supabase.from('flagged_questions').upsert(
    {
      student_id: userId,
      question_id: questionId,
      flagged_at: new Date().toISOString(),
      deleted_at: null,
    },
    { onConflict: 'student_id,question_id' },
  )
  if (error) {
    console.error('[toggleFlag] Flag error:', error.message)
    return { success: false, error: mapProgressRpcError(error.message, 'Failed to flag') }
  }
  return { success: true, flagged: true }
}

/**
 * Applies the requested state, or toggles when `desired` is absent. A request for the state
 * the question is already in writes nothing, so a resent call cannot flip it back.
 */
export async function applyFlagState(
  supabase: ServerSupabaseClient,
  {
    userId,
    questionId,
    current,
    desired,
  }: {
    userId: string
    questionId: string
    current: boolean
    desired: boolean | undefined
  },
): Promise<FlagResult> {
  const target = desired ?? !current
  if (target === current) return { success: true, flagged: current }
  return target
    ? flagQuestion(supabase, userId, questionId)
    : unflagQuestion(supabase, userId, questionId)
}
