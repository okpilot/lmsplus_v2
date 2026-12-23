import type { createServerSupabaseClient } from '@repo/db/server'
import type { ActionResult } from '@/lib/action-result'
import { matchRpcError } from '@/lib/rpc-error-match'

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>

const ERROR_MESSAGES: Record<string, string> = {
  not_authenticated: 'Not authenticated',
  not_admin: 'Admin permission required',
  admin_not_found: 'Admin permission required',
  user_not_found: 'Student not found',
  invalid_input: 'The name or the date of birth was not accepted. Check both and save again.',
  live_exam_in_progress: 'You can change this after your exam.',
}

/** Staff write of name and date of birth. A value that is not given stays as stored. */
export async function setUserIdentity(
  supabase: Supabase,
  identity: { userId: string; fullName: string | undefined; dateOfBirth: string | undefined },
): Promise<ActionResult> {
  const { error } = await supabase.rpc('set_user_identity', {
    p_user_id: identity.userId,
    p_full_name: identity.fullName,
    p_date_of_birth: identity.dateOfBirth,
  })
  if (!error) return { success: true }
  console.error('[setUserIdentity] RPC error:', error.message)
  return {
    success: false,
    error: matchRpcError(error.message, ERROR_MESSAGES) ?? 'Failed to update student',
  }
}
