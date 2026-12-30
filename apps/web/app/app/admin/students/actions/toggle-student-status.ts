'use server'

import { adminClient } from '@repo/db/admin'
import { ToggleStudentStatusSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/lib/action-result'
import { recordAuthEvent } from '@/lib/audit/record-auth-event'
import { requireAdmin } from '@/lib/auth/require-admin'

export async function toggleStudentStatus(input: unknown): Promise<ActionResult> {
  const parsed = ToggleStudentStatusSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: 'Invalid input' }
  }

  const { userId, organizationId, supabase } = await requireAdmin()
  const { id, deactivate } = parsed.data

  if (id === userId) {
    return { success: false, error: 'Cannot deactivate your own account' }
  }

  const { error: fetchErr } = await adminClient
    .from('users')
    .select('id')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .single()

  if (fetchErr) {
    if (fetchErr.code === 'PGRST116') {
      return { success: false, error: 'Student not found' }
    }
    console.error('[toggleStudentStatus] Fetch error:', fetchErr.message)
    return { success: false, error: 'Failed to update student status' }
  }

  const { data: changed, error } = await adminClient
    .from('users')
    .update(
      deactivate
        ? { deleted_at: new Date().toISOString(), deleted_by: userId }
        : { deleted_at: null, deleted_by: null },
    )
    .eq('id', id)
    .eq('organization_id', organizationId)
    .filter('deleted_at', deactivate ? 'is' : 'not.is', null)
    .select('id')
  if (error) {
    console.error('[toggleStudentStatus] Update error:', error.message)
    return {
      success: false,
      error: `Failed to ${deactivate ? 'deactivate' : 'reactivate'} student`,
    }
  }

  // No row: the person is in the wanted state already.
  if (deactivate && changed.length > 0) {
    // Best-effort: the student is deactivated, so a failed audit write is logged, not surfaced.
    await recordAuthEvent(supabase, {
      eventType: 'user.deactivated',
      resourceId: id,
      context: 'toggleStudentStatus',
    })
  }
  revalidatePath('/app/admin/students')
  return { success: true }
}
