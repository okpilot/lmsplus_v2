'use server'

import { ExtendAttemptSchema } from '@repo/db/schema'
import { requireStaff } from '@/lib/auth/require-staff'
import {
  ATTEMPT_GONE,
  EXTEND_LIMIT,
  EXTEND_NOT_RUNNING,
  type NoteResult,
  noteFailure,
  revalidateNote,
} from './note-action-result'

export async function extendAttempt(input: unknown): Promise<NoteResult> {
  const parsed = ExtendAttemptSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { sessionId, sittingId, seconds, reason } = parsed.data
  const { error } = await supabase.rpc('extend_internal_attempt', {
    p_session_id: sessionId,
    p_seconds: seconds,
    p_reason: reason,
  })
  if (error) {
    return noteFailure(
      error.message,
      {
        sitting_not_found: ATTEMPT_GONE,
        attempt_not_running: EXTEND_NOT_RUNNING,
        extension_limit: EXTEND_LIMIT,
      },
      'Failed to extend time',
    )
  }
  revalidateNote(sittingId)
  return { success: true }
}
