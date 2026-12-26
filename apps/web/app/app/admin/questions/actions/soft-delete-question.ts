'use server'

import { adminClient } from '@repo/db/admin'
import { SoftDeleteQuestionSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/lib/action-result'
import { requireAdmin } from '@/lib/auth/require-admin'

/**
 * Service role: `tenant_isolation` shows only rows with `deleted_at IS NULL`, and Postgres tests the
 * updated row against it too, so RLS refuses this write. Keep that filter in the policy: without it
 * each read of `questions` must filter deleted rows. The service role bypasses RLS, so the filters
 * below stop a delete in another organisation and keep the record of the first delete.
 */
export async function softDeleteQuestion(input: unknown): Promise<ActionResult> {
  const parsed = SoftDeleteQuestionSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: 'Invalid input' }
  }

  const { userId, organizationId } = await requireAdmin()

  const { data, error } = await adminClient
    .from('questions')
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: userId,
    })
    .eq('id', parsed.data.id)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .select('id')

  if (error) {
    console.error('[softDeleteQuestion] DB error:', error.message)
    return { success: false, error: 'Failed to delete question' }
  }
  if (!data?.length) {
    return { success: false, error: 'Question not found or not accessible' }
  }

  revalidatePath('/app/admin/questions')
  return { success: true }
}
