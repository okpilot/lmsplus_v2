'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { recordOwnPasswordSet } from '@/lib/auth/finish-self-password-change'
import { isRecoverySignIn } from '@/lib/auth/is-recovery-sign-in'
import { isSessionExpiredAuthError } from '@/lib/auth/is-session-expired-error'
import { NewPasswordSchema } from '@/lib/auth/new-password-schema'
import { clearRecoveryPendingCookie } from '@/lib/auth/recovery-pending-cookie'
import { readVerifiedClaims } from '@/lib/auth/verify-session-user'

export type ResetOwnPasswordResult =
  { ok: true } | { ok: false; isSessionMissing: boolean; message: string }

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
  if (!isRecoverySignIn(claims)) return endRefusedReset(supabase)

  return finishPasswordReset(supabase, { userId: user.id, password: parsed.data.password })
}

/** Signs this device out, so that a refused person does not stay signed in. */
async function endRefusedReset(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
): Promise<never> {
  // With the cookie, the next sign-in goes to the reset page and gets no login record.
  await clearRecoveryPendingCookie()
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) console.error('[resetOwnPassword] sign-out failed:', error.code ?? error.name)
  redirect('/?error=reset_expired')
}

/** Applies the new password, audits, clears the pending-password marker, then signs out. */
async function finishPasswordReset(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  { userId, password }: { userId: string; password: string },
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

  // The audit runs before signOut() because it uses the caller's own session.
  await recordOwnPasswordSet(supabase, { userId, context: 'resetOwnPassword' })

  const { error: signOutError } = await supabase.auth.signOut()
  if (signOutError) {
    console.error('[resetOwnPassword] sign-out failed:', signOutError.code ?? signOutError.name)
    // The library removes the session of this device only with this scope when the request fails.
    const { error: localError } = await supabase.auth.signOut({ scope: 'local' })
    if (localError)
      console.error('[resetOwnPassword] sign-out failed:', localError.code ?? localError.name)
  }

  return { ok: true }
}
