'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { collectUserData } from '@/lib/gdpr/collect-user-data'
import { addOwnVoidedAnswers } from '@/lib/gdpr/collect-voided-answers-query'
import type { GdprExportPayload } from '@/lib/gdpr/types'
import { hasLiveInternalExam } from '@/lib/queries/live-internal-exam'

type ExportResult = { success: true; data: GdprExportPayload } | { success: false; error: string }

export async function exportMyData(): Promise<ExportResult> {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError || !user || !(await verifySessionUser(supabase))) {
    return { success: false, error: 'Not authenticated' }
  }

  try {
    // No partial export: a live internal exam closes the history that the export reads.
    if (await hasLiveInternalExam(supabase)) {
      return {
        success: false,
        error: 'Data export is unavailable while an internal exam is running',
      }
    }
    const collected = await collectUserData(supabase, user.id)
    const data = await addOwnVoidedAnswers(supabase, collected)
    return { success: true, data }
  } catch (err) {
    console.error('[exportMyData] Export failed:', err instanceof Error ? err.message : err)
    return { success: false, error: 'Failed to export data' }
  }
}
