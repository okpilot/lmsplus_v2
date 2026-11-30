'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import {
  type ActiveInternalExamSession,
  classifyRows,
  loadActiveRows,
  loadOrgId,
} from './_active-session-row'

export type { ActiveInternalExamSession }

export type GetActiveInternalExamSessionResult =
  | {
      success: true
      sessions: ActiveInternalExamSession[]
      orphanedSessionIds: string[]
      expiredSessionIds: string[]
    }
  | { success: false; error: string }

export async function getActiveInternalExamSession(): Promise<GetActiveInternalExamSessionResult> {
  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return { success: false, error: 'Not authenticated' }
    const orgId = await loadOrgId(supabase, user.id)
    if (orgId === null) return { success: false, error: 'Not authenticated' }
    if (orgId instanceof Error) return { success: false, error: orgId.message }

    const rows = await loadActiveRows(supabase, user.id, orgId)
    if (rows instanceof Error) return { success: false, error: rows.message }
    return { success: true, ...(await classifyRows(supabase, rows)) }
  } catch (err) {
    console.error('[getActiveInternalExamSession] Uncaught error:', err)
    return { success: false, error: 'Something went wrong. Please try again.' }
  }
}
