'use server'

import { EditSittingIncidentSchema } from '@repo/db/schema'
import { requireStaff } from '@/lib/auth/require-staff'
import {
  INCIDENT_GONE,
  NOT_AUTHOR,
  type NoteResult,
  noteFailure,
  RECORD_GONE,
  revalidateNote,
} from './note-action-result'

const OVERRIDES = {
  sitting_not_found: RECORD_GONE,
  incident_not_found: INCIDENT_GONE,
  not_author: NOT_AUTHOR,
}

export async function editSittingIncident(input: unknown): Promise<NoteResult> {
  const parsed = EditSittingIncidentSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { incidentId, sittingId, category, text } = parsed.data
  const { error } = await supabase.rpc('edit_sitting_incident', {
    p_incident_id: incidentId,
    p_category: category,
    p_text: text,
  })
  if (error) return noteFailure(error.message, OVERRIDES, 'Failed to edit incident')
  revalidateNote(sittingId)
  return { success: true }
}
