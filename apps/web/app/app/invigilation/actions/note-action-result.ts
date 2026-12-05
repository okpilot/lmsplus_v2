import { EXTEND_CAP_SECONDS } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import {
  revalidateSitting,
  sittingFailure,
} from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'

export type NoteResult = { success: true } | { success: false; error: string }

export const RELOAD = 'Reload the page.'
export const NOT_AUTHOR = 'Only the author or an administrator can change this.'
export const NOTE_GONE = `This note no longer exists. ${RELOAD}`
export const INCIDENT_GONE = `This incident no longer exists. ${RELOAD}`
export const RECORD_GONE = `This record is no longer in your sitting. ${RELOAD}`
export const ATTEMPT_GONE = `This attempt is no longer in your sitting. ${RELOAD}`
export const ATTEMPT_NOT_RUNNING =
  'This attempt can no longer be ended here. Reload to see its current state.'
export const EXTEND_NOT_RUNNING =
  'Time can no longer be added to this attempt. Reload to see its current state.'
export const EXTEND_LIMIT = `This extension would go past the ${EXTEND_CAP_SECONDS / 60} min limit. Reload to see the time already added.`

/** `overrides` win over `SITTING_RPC_ERRORS` for the exact RPC token. */
export function noteFailure(
  message: string,
  overrides: Readonly<Record<string, string>>,
  fallback: string,
): NoteResult {
  const own = overrides[message]
  if (own !== undefined) {
    console.error('[sitting] RPC error:', message)
    return { success: false, error: own }
  }
  return sittingFailure(message, fallback)
}

export function revalidateNote(sittingId: string) {
  revalidateSitting(sittingId)
  revalidatePath('/app/invigilation')
  revalidatePath(`/app/invigilation/${sittingId}`)
}
