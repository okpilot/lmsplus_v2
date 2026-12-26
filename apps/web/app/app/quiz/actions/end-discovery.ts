'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import type { ActionResult } from '@/lib/action-result'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { resolveZeroRowWrite } from './_caller-active'
import { NOT_ACTIVE } from './progress-error-messages'

// With `sessionId`, only that row ends: a slow request must not end a newer row.
const EndDiscoveryInput = z.object({ sessionId: z.uuid().optional() }).optional()

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

function discoveryRowsQuery(supabase: ServerSupabaseClient, userId: string, sessionId?: string) {
  const query = supabase
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('student_id', userId)
    .eq('mode', 'discovery')
    .is('ended_at', null)
    .is('deleted_at', null)
  return sessionId ? query.eq('id', sessionId) : query
}

function zeroRowResult(supabase: ServerSupabaseClient, userId: string) {
  return resolveZeroRowWrite<ActionResult, ActionResult>(supabase, {
    userId,
    tag: 'endDiscovery',
    whenActive: { success: true },
    whenInactive: { success: false, error: NOT_ACTIVE },
    whenError: { success: false, error: 'Failed to exit discovery' },
  })
}

/**
 * Soft-deletes the active discovery session of the caller. Zero rows is a success, except for a
 * deactivated caller: RLS refuses that write without an error.
 */
export async function endDiscovery(raw?: unknown): Promise<ActionResult> {
  let input: { sessionId?: string } | undefined
  try {
    input = EndDiscoveryInput.parse(raw)
  } catch {
    return { success: false, error: 'Invalid input' }
  }

  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return { success: false, error: 'Not authenticated' }

    const query = discoveryRowsQuery(supabase, user.id, input?.sessionId)
    const { data, error } = await query.select('id')

    if (error) {
      console.error('[endDiscovery] Soft-delete error:', error.message, error.code)
      return { success: false, error: 'Failed to exit discovery' }
    }
    if (data?.length) {
      console.log('[endDiscovery] Exited', data.length, 'discovery session(s)')
      return { success: true }
    }
    return zeroRowResult(supabase, user.id)
  } catch (err) {
    console.error('[endDiscovery] Uncaught error:', err)
    return { success: false, error: 'Something went wrong. Please try again.' }
  }
}
