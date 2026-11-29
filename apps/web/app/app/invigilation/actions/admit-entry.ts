'use server'

import { ExamSittingEntryAdmitSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import {
  revalidateSitting,
  sittingFailure,
} from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'
import { requireStaff } from '@/lib/auth/require-staff'

const STALE_TOKENS: ReadonlySet<string> = new Set([
  'sitting_not_open',
  'sitting_closed',
  'sitting_day_ended',
])

function revalidateAdmit(sittingId: string) {
  revalidateSitting(sittingId)
  revalidatePath('/app/invigilation')
  revalidatePath(`/app/invigilation/${sittingId}`)
}

export async function admitEntry(
  input: unknown,
): Promise<{ success: true } | { success: false; error: string }> {
  const parsed = ExamSittingEntryAdmitSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { entryId, sittingId } = parsed.data
  const { error } = await supabase.rpc('admit_sitting_entry', { p_entry_id: entryId })
  if (error?.message === 'sitting_not_found') {
    console.error('[sitting] RPC error:', error.message)
    revalidateAdmit(sittingId)
    return {
      success: false,
      error: 'This candidate or sitting is no longer available to you. Reload the page.',
    }
  }
  if (error?.message === 'entry_has_attempt') {
    console.error('[sitting] RPC error:', error.message)
    revalidateAdmit(sittingId)
    return { success: false, error: 'This candidate has already started. Reload the page.' }
  }
  if (error && STALE_TOKENS.has(error.message)) revalidateAdmit(sittingId)
  if (error) return sittingFailure(error.message, 'Failed to admit candidate')
  revalidateAdmit(sittingId)
  return { success: true }
}
