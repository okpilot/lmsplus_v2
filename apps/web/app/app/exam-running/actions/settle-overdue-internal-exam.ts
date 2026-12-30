'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { redirect, unstable_rethrow } from 'next/navigation'
import { z } from 'zod'
import { SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages'
import type { ActionResult } from '@/lib/action-result'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { reportUrl } from '@/lib/constants/report-paths'
import { matchRpcError } from '@/lib/rpc-error-match'
import { START_INTERNAL_EXAM_ERROR_MESSAGES } from '../../internal-exam/actions/_error-messages'

const SessionIdSchema = z.uuid()
const INACTIVE = 'user not found or inactive'
const NOT_ACCESSIBLE = 'session not found or not accessible'
const NOT_OVERDUE = 'session is not overdue'
const CANNOT_CLOSE = 'Your exam cannot be closed here. Contact your invigilator.'
const KNOWN_ERRORS: Record<string, string> = {
  'not authenticated': SIGN_IN,
  not_authenticated: SIGN_IN,
  [INACTIVE]: START_INTERNAL_EXAM_ERROR_MESSAGES[INACTIVE] ?? '',
  [NOT_OVERDUE]: 'Your time is not over yet. Try again in a few seconds.',
  'session is not an exam': CANNOT_CLOSE,
  'session has no deadline to enforce': CANNOT_CLOSE,
}
const FAILED: ActionResult = {
  success: false,
  error: 'Could not show your result. Try again. If this does not work, contact your invigilator.',
}

/** Form action: closes the caller's overdue internal exam, then opens its report. */
export async function settleOverdueInternalExam(
  _prev: unknown,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = SessionIdSchema.safeParse(formData.get('sessionId'))
  if (!parsed.success) return FAILED
  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return { success: false, error: SIGN_IN }
    const { error } = await supabase.rpc('complete_overdue_exam_session', {
      p_session_id: parsed.data,
    })
    if (!error) redirect(reportUrl('internal_exam', parsed.data))
    console.error('[settleOverdueInternalExam] RPC error:', error.message)
    if (error.message === NOT_ACCESSIBLE) redirect('/app/exam-running')
    const known = matchRpcError(error.message, KNOWN_ERRORS)
    return known ? { success: false, error: known } : FAILED
  } catch (e) {
    unstable_rethrow(e)
    console.error('[settleOverdueInternalExam] Unexpected error:', e)
    return FAILED
  }
}
