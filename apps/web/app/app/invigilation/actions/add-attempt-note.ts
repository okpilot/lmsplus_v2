'use server'

import { AttemptNoteSchema } from '@repo/db/schema'
import { requireStaff } from '@/lib/auth/require-staff'
import { ATTEMPT_GONE, type NoteResult, noteFailure, revalidateNote } from './note-action-result'

export async function addAttemptNote(input: unknown): Promise<NoteResult> {
  const parsed = AttemptNoteSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { sessionId, sittingId, text } = parsed.data
  const { error } = await supabase.rpc('add_attempt_note', {
    p_session_id: sessionId,
    p_text: text,
  })
  if (error) {
    return noteFailure(error.message, { sitting_not_found: ATTEMPT_GONE }, 'Failed to add note')
  }
  revalidateNote(sittingId)
  return { success: true }
}
