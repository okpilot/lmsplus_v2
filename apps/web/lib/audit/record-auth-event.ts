import type { createServerSupabaseClient } from '@repo/db/server'
import type { Json } from '@repo/db/types'

type AuthEventType =
  'user.password_changed' | 'user.password_reset' | 'user.deactivated' | 'user.created'

type RecordAuthEventOpts = {
  eventType: AuthEventType
  resourceId: string
  /** Log-prefix label for the best-effort failure line, e.g. 'toggleStudentStatus'. */
  context: string
  metadata?: Record<string, Json>
}

/**
 * Best-effort audit write: a failure is logged and not returned, because the change of the caller
 * is already done. No try/catch: supabase-js returns an error of the call and does not throw it.
 */
export async function recordAuthEvent(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  { eventType, resourceId, context, metadata }: RecordAuthEventOpts,
): Promise<void> {
  const args = metadata
    ? { p_event_type: eventType, p_resource_id: resourceId, p_metadata: metadata }
    : { p_event_type: eventType, p_resource_id: resourceId }
  const { error } = await supabase.rpc('record_auth_event', args)
  if (error) {
    console.error(`[${context}] Audit event failed:`, error.message)
  }
}
