import type { createServerSupabaseClient } from '@repo/db/server'
import type { ActionResult } from '@/lib/action-result'
import { quoteOrValue } from '@/lib/utils/quote-or-value'
import { resolveZeroRowWrite } from './_caller-active'
import { mapProgressRpcError, NOT_ACTIVE } from './progress-error-messages'

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>
type DiscardTarget = { sessionId: string; userId: string; deviceId?: string }

export const NOT_FOUND: ActionResult = {
  success: false,
  error: 'Session not found or already discarded',
}
export const DISCARD_FAILED = { success: false as const, error: 'Failed to discard quiz' }

/** The student's own open session, or null. A failed read is 'error' and is logged. */
export async function readOpenSession(supabase: ServerSupabaseClient, target: DiscardTarget) {
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select('id, mode, active_device_id')
    .eq('id', target.sessionId)
    .eq('student_id', target.userId)
    .is('ended_at', null)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[discardQuiz] Session lookup error:', error.message, error.code)
    return 'error'
  }
  return data
}

/**
 * Soft-deletes the student's own open session and gives the number of changed rows. With a
 * device id, a session that another device holds is not changed. A failed write is null and
 * is logged.
 */
export async function softDeleteSession(
  supabase: ServerSupabaseClient,
  { sessionId, userId, deviceId }: DiscardTarget,
): Promise<number | null> {
  let update = supabase
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', sessionId)
    .eq('student_id', userId)
    .is('ended_at', null)
  if (deviceId) {
    update = update.or(`active_device_id.is.null,active_device_id.eq.${quoteOrValue(deviceId)}`)
  }
  const { data, error } = await update.select('id')
  if (error) {
    console.error(
      '[discardQuiz] Session soft-delete error:',
      error.message,
      error.code,
      error.details,
    )
    return null
  }
  return data?.length ?? 0
}

/** The answer for a discard that changed no row. */
export async function zeroRowResult(
  supabase: ServerSupabaseClient,
  target: DiscardTarget,
): Promise<ActionResult> {
  if (target.deviceId) {
    const session = await readOpenSession(supabase, target)
    if (session === 'error') return DISCARD_FAILED
    if (session?.active_device_id && session.active_device_id !== target.deviceId) {
      return {
        success: false,
        error: mapProgressRpcError('session_taken_over', DISCARD_FAILED.error),
      }
    }
  }
  return resolveZeroRowWrite<ActionResult, ActionResult>(supabase, {
    userId: target.userId,
    tag: 'discardQuiz',
    whenActive: NOT_FOUND,
    whenInactive: { success: false, error: NOT_ACTIVE },
    whenError: DISCARD_FAILED,
  })
}
