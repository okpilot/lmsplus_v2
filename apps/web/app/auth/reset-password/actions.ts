'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { recordOwnPasswordSet } from '@/lib/auth/finish-self-password-change'
import { isPasswordSignIn } from '@/lib/auth/is-password-sign-in'
import { isRecoverySignIn } from '@/lib/auth/is-recovery-sign-in'
import { isSessionExpiredAuthError } from '@/lib/auth/is-session-expired-error'
import { NewPasswordSchema } from '@/lib/auth/new-password-schema'
import { signInWithNewPassword } from '@/lib/auth/sign-in-with-new-password'
import { signOutAllSessions } from '@/lib/auth/sign-out-all-sessions'
import { readVerifiedClaims } from '@/lib/auth/verify-session-user'

/** A successful reset redirects, so only a failure returns. */
export type ResetOwnPasswordResult = { ok: false; isSessionMissing: boolean; message: string }

const SESSION_EXPIRED_MESSAGE = 'Your reset session has expired. Please request a new code.'
const UPDATE_FAILED_MESSAGE = 'Unable to update password. Please try again.'

export async function resetOwnPassword(raw: unknown): Promise<ResetOwnPasswordResult> {
  const parsed = NewPasswordSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      isSessionMissing: false,
      message: parsed.error.issues[0]?.message ?? 'Invalid input',
    }
  }

  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError || !user) {
    return { ok: false, isSessionMissing: true, message: SESSION_EXPIRED_MESSAGE }
  }
  const claims = await readVerifiedClaims(supabase)
  if (!claims) {
    return { ok: false, isSessionMissing: false, message: UPDATE_FAILED_MESSAGE }
  }
  if (!isRecoverySignIn(claims)) return endRefusedReset(supabase, claims)

  return finishPasswordReset(supabase, {
    userId: user.id,
    email: user.email,
    password: parsed.data.password,
  })
}

/** A password sign-in stays, and the page says so. Another refused sign-in leaves this device. */
async function endRefusedReset(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  claims: Awaited<ReturnType<typeof readVerifiedClaims>>,
): Promise<never> {
  if (isPasswordSignIn(claims)) redirect('/auth/reset-password')
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) console.error('[resetOwnPassword] sign-out failed:', error.code ?? error.name)
  redirect('/?error=reset_expired')
}

/** Applies the new password, signs in with it, audits, clears the marker, then signs out. */
async function finishPasswordReset(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  { userId, email, password }: { userId: string; email: string | undefined; password: string },
): Promise<ResetOwnPasswordResult> {
  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    const isSessionMissing = isSessionExpiredAuthError(error)
    return {
      ok: false,
      isSessionMissing,
      message: isSessionMissing ? SESSION_EXPIRED_MESSAGE : UPDATE_FAILED_MESSAGE,
    }
  }

  // A failed sign-in is logged and does not stop the rest: the password is already saved.
  await signInWithNewPassword(supabase, { email, password, context: 'resetOwnPassword' })
  // The audit runs before signOut() because it uses the caller's own session.
  await recordOwnPasswordSet(supabase, { userId, context: 'resetOwnPassword' })

  await signOutAllSessions(supabase, 'resetOwnPassword')
  redirect('/auth/reset-password/changed')
}
