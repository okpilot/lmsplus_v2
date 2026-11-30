'use server'

import { DeleteAttemptNoteSchema } from '@repo/db/schema'
import { requireStaff } from '@/lib/auth/require-staff'
import {
  NOT_AUTHOR,
  NOTE_GONE,
  type NoteResult,
  noteFailure,
  RECORD_GONE,
  revalidateNote,
} from './note-action-result'

const OVERRIDES = {
  sitting_not_found: RECORD_GONE,
  note_not_found: NOTE_GONE,
  not_author: NOT_AUTHOR,
}

export async function deleteAttemptNote(input: unknown): Promise<NoteResult> {
  const parsed = DeleteAttemptNoteSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { noteId, sittingId } = parsed.data
  const { error } = await supabase.rpc('delete_attempt_note', { p_note_id: noteId })
  if (error) return noteFailure(error.message, OVERRIDES, 'Failed to delete note')
  revalidateNote(sittingId)
  return { success: true }
}
