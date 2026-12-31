import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { AuthShell } from '@/components/auth/auth-shell'
import {
  isPasswordSignIn,
  isRecoverySignIn,
  RECOVERY_SIGN_IN_SECONDS,
} from '@/lib/auth/is-recovery-sign-in'
import { readVerifiedClaims } from '@/lib/auth/verify-session-user'
import { ResetPasswordForm } from './_components/reset-password-form'

export default async function ResetPasswordPage() {
  const supabase = await createServerSupabaseClient()
  const claims = await readVerifiedClaims(supabase)
  if (!isRecoverySignIn(claims)) {
    // A page cannot delete cookies, so the sign-out route ends the old sign-in.
    // The login page sends a password sign-in on to the app.
    redirect(claims && !isPasswordSignIn(claims) ? '/auth/signout' : '/')
  }

  return (
    <AuthShell subtitle="Password reset">
      <ResetPasswordForm minutes={RECOVERY_SIGN_IN_SECONDS / 60} />
    </AuthShell>
  )
}
