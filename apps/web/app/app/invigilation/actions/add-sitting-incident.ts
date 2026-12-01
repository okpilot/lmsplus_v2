'use server'

import { SittingIncidentSchema } from '@repo/db/schema'
import { requireStaff } from '@/lib/auth/require-staff'
import { type NoteResult, noteFailure, revalidateNote } from './note-action-result'

export async function addSittingIncident(input: unknown): Promise<NoteResult> {
  const parsed = SittingIncidentSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { sittingId, category, text } = parsed.data
  const { error } = await supabase.rpc('add_sitting_incident', {
    p_sitting_id: sittingId,
    p_category: category,
    p_text: text,
  })
  if (error) return noteFailure(error.message, {}, 'Failed to log incident')
  revalidateNote(sittingId)
  return { success: true }
}
