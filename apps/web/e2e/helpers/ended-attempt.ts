import { signInAsAdmin } from './admin-supabase'

/** Ends an internal-exam attempt through the staff RPC (no End UI yet). */
export async function endAttemptAsAdmin(
  sessionId: string,
  reason: 'misconduct' | 'technical',
  text: string,
): Promise<void> {
  const staff = await signInAsAdmin()
  const { error } = await staff.rpc('end_internal_attempt', {
    p_session_id: sessionId,
    p_reason: reason,
    p_text: text,
  })
  if (error) throw new Error(`end_internal_attempt: ${error.message}`)
}
