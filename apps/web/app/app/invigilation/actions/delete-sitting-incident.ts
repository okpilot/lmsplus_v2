'use server'

import { DeleteSittingIncidentSchema } from '@repo/db/schema'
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

export async function deleteSittingIncident(input: unknown): Promise<NoteResult> {
  const parsed = DeleteSittingIncidentSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { incidentId, sittingId } = parsed.data
  const { error } = await supabase.rpc('delete_sitting_incident', { p_incident_id: incidentId })
  if (error) return noteFailure(error.message, OVERRIDES, 'Failed to delete incident')
  revalidateNote(sittingId)
  return { success: true }
}
