'use server'

import { ToggleExamConfigSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/lib/action-result'
import { requireAdmin } from '@/lib/auth/require-admin'
import { checkEnableReadiness } from './exam-config-readiness'
import { applyEnabled } from './exam-config-write'

export async function toggleExamConfig(input: unknown): Promise<ActionResult> {
  const parsed = ToggleExamConfigSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }

  const { supabase, organizationId } = await requireAdmin()
  const { subjectId, enabled } = parsed.data

  // If enabling, verify config + distributions exist
  if (enabled) {
    const notReady = await checkEnableReadiness(supabase, organizationId, subjectId)
    if (notReady) return notReady
  }

  const result = await applyEnabled(supabase, { organizationId, subjectId, enabled })
  if (!result.success) return result

  revalidatePath('/app/admin/exam-config')
  return { success: true }
}
