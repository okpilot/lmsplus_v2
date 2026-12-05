'use server'

import { EndAttemptSchema } from '@repo/db/schema'
import { requireStaff } from '@/lib/auth/require-staff'
import {
  ATTEMPT_GONE,
  ATTEMPT_NOT_RUNNING,
  type NoteResult,
  noteFailure,
  revalidateNote,
} from './note-action-result'

export async function endAttempt(input: unknown): Promise<NoteResult> {
  const parsed = EndAttemptSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { sessionId, sittingId, reason, text } = parsed.data
  const { error } = await supabase.rpc('end_internal_attempt', {
    p_session_id: sessionId,
    p_reason: reason,
    p_text: text,
  })
  if (error) {
    return noteFailure(
      error.message,
      { sitting_not_found: ATTEMPT_GONE, attempt_not_running: ATTEMPT_NOT_RUNNING },
      'Failed to end exam',
    )
  }
  revalidateNote(sittingId)
  return { success: true }
}
