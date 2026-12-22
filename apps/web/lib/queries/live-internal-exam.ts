import type { createServerSupabaseClient } from '@repo/db/server'
import { isSessionOverdue } from '@/lib/session-deadline'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

/**
 * Session id of the caller's live internal exam, or null (get_live_internal_exam, #1397).
 * With a signal, expiry is an RPC error. Fails closed: an RPC error, an unexpected payload or a row without an id throws.
 */
export async function getLiveInternalExamId(
  supabase: SupabaseClient,
  signal?: AbortSignal,
): Promise<string | null> {
  const query = supabase.rpc('get_live_internal_exam')
  const { data, error } = await (signal ? query.abortSignal(signal) : query)
  if (error) {
    console.error('[hasLiveInternalExam] RPC error:', error.message)
    throw new Error('Failed to check the live exam')
  }
  if (!Array.isArray(data)) {
    console.error('[hasLiveInternalExam] Unexpected payload:', typeof data)
    throw new Error('Failed to check the live exam')
  }
  if (data.length === 0) return null
  const sessionId: unknown = data[0]?.session_id
  if (typeof sessionId !== 'string') {
    console.error('[hasLiveInternalExam] Unexpected payload:', typeof sessionId)
    throw new Error('Failed to check the live exam')
  }
  return sessionId
}

/** True while the caller has a live internal exam. Fails closed like getLiveInternalExamId. */
export async function hasLiveInternalExam(supabase: SupabaseClient): Promise<boolean> {
  return (await getLiveInternalExamId(supabase)) !== null
}

/** True when the attempt is past its deadline. Fails open: a read error, a missing row or limit is not overdue. */
async function isAttemptOverdue(
  supabase: SupabaseClient,
  { sessionId, userId, signal }: { sessionId: string; userId: string; signal: AbortSignal },
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('quiz_sessions')
      .select('started_at, time_limit_seconds, extra_seconds')
      .eq('id', sessionId)
      .eq('student_id', userId)
      .is('deleted_at', null)
      .abortSignal(signal)
      .maybeSingle()
    if (error) {
      console.error('[getLiveInternalExamState] Session read failed:', error.message)
      return false
    }
    if (
      !data ||
      typeof data.started_at !== 'string' ||
      typeof data.time_limit_seconds !== 'number'
    ) {
      return false
    }
    return isSessionOverdue(data.started_at, data.time_limit_seconds, data.extra_seconds ?? 0)
  } catch (e) {
    console.error('[getLiveInternalExamState] Session read threw:', e)
    return false
  }
}

/** The caller's live internal exam and whether it is past its deadline, or null (#2207). The live-exam RPC fails closed; the row read fails open. */
export async function getLiveInternalExamState(
  supabase: SupabaseClient,
  signal: AbortSignal,
  userId: string,
): Promise<{ sessionId: string; overdue: boolean } | null> {
  const sessionId = await getLiveInternalExamId(supabase, signal)
  if (!sessionId) return null
  return { sessionId, overdue: await isAttemptOverdue(supabase, { sessionId, userId, signal }) }
}
