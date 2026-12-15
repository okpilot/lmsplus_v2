import type { createServerSupabaseClient } from '@repo/db/server'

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
