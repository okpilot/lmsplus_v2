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

  const readError = await findStudent(id, organizationId)
  if (readError) {
    return { success: false, error: readError }
  }

  const { data: changed, error } = await writeStatus({ id, deactivate, userId, organizationId })
  if (error) {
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

/** Returns the error text, or null if the person is in the organisation. */
async function findStudent(id: string, organizationId: string): Promise<string | null> {
  const { error: fetchErr } = await adminClient
    .from('users')
    .select('id')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .single()

  if (!fetchErr) return null
  if (fetchErr.code === 'PGRST116') return 'Student not found'
  console.error('[toggleStudentStatus] Fetch error:', fetchErr.message)
  return 'Failed to update student status'
}

async function writeStatus(opts: {
  id: string
  deactivate: boolean
  userId: string
  organizationId: string
}) {
  const { id, deactivate, userId, organizationId } = opts
  const result = await adminClient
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
  if (result.error) {
    console.error('[toggleStudentStatus] Update error:', result.error.message)
  }
  return result
}
