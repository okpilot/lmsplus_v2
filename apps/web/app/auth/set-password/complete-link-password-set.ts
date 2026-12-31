import type { createServerSupabaseClient } from '@repo/db/server'
import { recordOwnPasswordSet } from '@/lib/auth/finish-self-password-change'
import { signOutAllSessions } from '@/lib/auth/sign-out-all-sessions'

export type SetPasswordFromLinkResult =
  | { success: true; redirectTo: string }
  | { success: false; error: string; linkInvalid?: true; redirectTo?: string }

const SAVE_FAILED_MESSAGE = 'We could not save that password. Choose a password on the next screen.'
const SAVE_FAILED_MESSAGES: Record<string, string> = {
  same_password: 'That is your current password. Choose a different one on the next screen.',
  weak_password: 'That password is too weak. Choose a stronger one on the next screen.',
}

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>
type Input = { userId: string; password: string; email: string | undefined }

/**
 * Runs after `verifyOtp` has consumed the link token and opened a recovery session. Saves the
 * password, then signs in with it: the app counts only a password sign-in as signed in.
 */
export async function completeLinkPasswordSet(
  supabase: Supabase,
  { userId, password, email }: Input,
): Promise<SetPasswordFromLinkResult> {
  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    console.error('[setPasswordFromLink] Auth update error:', error.message)
    return {
      success: false,
      error: (error.code && SAVE_FAILED_MESSAGES[error.code]) || SAVE_FAILED_MESSAGE,
      redirectTo: '/auth/reset-password',
    }
  }

  await recordOwnPasswordSet(supabase, { userId, context: 'setPasswordFromLink' })

  if (!(await signInWithNewPassword(supabase, email, password))) {
    await signOutAllSessions(supabase, 'setPasswordFromLink')
    return { success: true, redirectTo: '/auth/reset-password/changed' }
  }

  // Non-fatal: the password is set, so a failed revoke is logged, not surfaced.
  const { error: signOutError } = await supabase.auth.signOut({ scope: 'others' })
  if (signOutError) {
    console.error('[setPasswordFromLink] sign-out others failed:', signOutError.message)
  }

  return { success: true, redirectTo: '/auth/login-complete' }
}

/** False, with a log line, when the password sign-in did not happen. */
async function signInWithNewPassword(
  supabase: Supabase,
  email: string | undefined,
  password: string,
): Promise<boolean> {
  if (!email) {
    console.error('[setPasswordFromLink] no email to sign in with')
    return false
  }
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (!error) return true
    console.error('[setPasswordFromLink] sign-in failed:', error.code ?? error.name)
  } catch (err) {
    console.error('[setPasswordFromLink] sign-in failed:', err instanceof Error ? err.message : err)
  }
  return false
}
