import { signInAsAdmin } from './admin-supabase'
import { signInAsInstructorClient } from './instructor-supabase'

/** Ends an internal-exam attempt through the staff RPC (setup shortcut); `end_actor` follows the caller's role. */
export async function endAttemptAs(
  role: 'admin' | 'invigilator',
  sessionId: string,
  reason: 'misconduct' | 'technical',
  text: string,
): Promise<void> {
  const staff = role === 'admin' ? await signInAsAdmin() : await signInAsInstructorClient()
  const { error } = await staff.rpc('end_internal_attempt', {
    p_session_id: sessionId,
    p_reason: reason,
    p_text: text,
  })
  if (error) throw new Error(`end_internal_attempt: ${error.message}`)
}

export function endAttemptAsAdmin(
  sessionId: string,
  reason: 'misconduct' | 'technical',
  text: string,
): Promise<void> {
  return endAttemptAs('admin', sessionId, reason, text)
}
