import type { createServerSupabaseClient } from '@repo/db/server'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

/**
 * True while the caller has a live internal exam (get_live_internal_exam, #1397).
 * Fails closed: an RPC error or an unexpected payload throws, so the caller refuses.
 */
export async function hasLiveInternalExam(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase.rpc('get_live_internal_exam')
  if (error) {
    console.error('[hasLiveInternalExam] RPC error:', error.message)
    throw new Error('Failed to check the live exam')
  }
  if (!Array.isArray(data)) {
    console.error('[hasLiveInternalExam] Unexpected payload:', typeof data)
    throw new Error('Failed to check the live exam')
  }
  return data.length > 0
}
