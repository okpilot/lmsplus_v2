'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import type { ActionResult } from '@/lib/action-result'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { discardBlockedError } from './_discard-guard'
import {
  DISCARD_FAILED,
  NOT_FOUND,
  readOpenSession,
  softDeleteSession,
  zeroRowResult,
} from './_discard-session'

function logBlockedDiscard(mode: string, sessionId: string, userId: string) {
  console.error('[discardQuiz] Rejected', mode, 'discard for session', sessionId, 'user', userId)
}

const DiscardQuizInput = z.object({
  sessionId: z.uuid(),
  deviceId: z.uuid().optional(),
})

export async function discardQuiz(raw: unknown): Promise<ActionResult> {
  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return { success: false, error: 'Not authenticated' }
    const parsed = DiscardQuizInput.safeParse(raw)
    if (!parsed.success) return { success: false, error: 'Invalid input' }
    const target = { ...parsed.data, userId: user.id }

    const existing = await readOpenSession(supabase, target)
    if (existing === 'error') return DISCARD_FAILED
    if (!existing) return NOT_FOUND
    const blockedError = discardBlockedError(existing.mode)
    if (blockedError) {
      logBlockedDiscard(existing.mode, target.sessionId, user.id)
      return { success: false, error: blockedError }
    }

    const rows = await softDeleteSession(supabase, target)
    if (rows === null) return DISCARD_FAILED
    if (rows === 0) return await zeroRowResult(supabase, target)
    console.log(
      '[discardQuiz] Success — session',
      target.sessionId,
      'soft-deleted for user',
      user.id,
    )
    return { success: true }
  } catch (err) {
    console.error('[discardQuiz] Uncaught error:', err)
    return { success: false, error: 'Something went wrong. Please try again.' }
  }
}
