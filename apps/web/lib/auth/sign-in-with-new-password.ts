import type { createServerSupabaseClient } from '@repo/db/server'

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>
type Input = { email: string | undefined; password: string; context: string }

/** False, with a log line, when the password sign-in did not happen. */
export async function signInWithNewPassword(
  supabase: Supabase,
  { email, password, context }: Input,
): Promise<boolean> {
  if (!email) {
    console.error(`[${context}] no email to sign in with`)
    return false
  }
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (!error) return true
    console.error(`[${context}] sign-in failed:`, error.code ?? error.name)
  } catch (err) {
    console.error(`[${context}] sign-in failed:`, err instanceof Error ? err.message : err)
  }
  return false
}
