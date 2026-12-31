import type { createServerSupabaseClient } from '@repo/db/server'

/** Signs out on all devices. If that fails, removes at least the session of this device. */
export async function signOutAllSessions(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  context: string,
): Promise<void> {
  const { error } = await supabase.auth.signOut()
  if (!error) return
  console.error(`[${context}] sign-out failed:`, error.code ?? error.name)
  // The library removes the session of this device only with this scope when the request fails.
  const { error: localError } = await supabase.auth.signOut({ scope: 'local' })
  if (localError) console.error(`[${context}] sign-out failed:`, localError.code ?? localError.name)
}
