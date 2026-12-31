import type { createServerSupabaseClient } from '@repo/db/server'
import { recordAuthEvent } from '@/lib/audit/record-auth-event'
import { clearPasswordPendingMarker } from './password-pending-marker'

type RecordOwnPasswordSetOpts = {
  userId: string
  /** Log-prefix label for the audit's best-effort failure line, e.g. 'setPasswordFromLink'. */
  context: string
}

/**
 * After a successful self `updateUser({ password })`. The database writes the event with the
 * password (Decision 431). The `user.password_changed` call here uses the caller's own session,
 * stores nothing and stays until a later release. This also clears the "own password not set"
 * marker, concurrently. Both are best-effort: the password is already changed.
 */
export async function recordOwnPasswordSet(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  { userId, context }: RecordOwnPasswordSetOpts,
): Promise<void> {
  await Promise.all([
    recordAuthEvent(supabase, {
      eventType: 'user.password_changed',
      resourceId: userId,
      context,
    }),
    clearPasswordPendingMarker(userId),
  ])
}
