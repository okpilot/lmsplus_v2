'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { redirect, unstable_rethrow } from 'next/navigation'
import { z } from 'zod'
import type { ActionResult } from '@/lib/action-result'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { reportUrl } from '@/lib/constants/report-paths'

const SessionIdSchema = z.uuid()
const NOT_OVERDUE_MESSAGE = 'session is not overdue'
const FAILED: ActionResult = { success: false, error: 'Could not show your result. Try again.' }

/** Form action: closes the caller's overdue internal exam, then opens its report (#2207). */
export async function settleOverdueInternalExam(
  _prev: unknown,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = SessionIdSchema.safeParse(formData.get('sessionId'))
  if (!parsed.success) return FAILED
  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return FAILED
    const { error } = await supabase.rpc('complete_overdue_exam_session', {
      p_session_id: parsed.data,
    })
    if (error) {
      console.error('[settleOverdueInternalExam] RPC error:', error.message)
      if (!error.message.includes(NOT_OVERDUE_MESSAGE)) return FAILED
    } else {
      redirect(reportUrl('internal_exam', parsed.data))
    }
  } catch (e) {
    unstable_rethrow(e)
    console.error('[settleOverdueInternalExam] Unexpected error:', e)
    return FAILED
  }
  redirect('/app/exam-running')
}
