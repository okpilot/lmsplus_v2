import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { AuthShell } from '@/components/auth/auth-shell'
import { isRecoverySignIn, RECOVERY_SIGN_IN_SECONDS } from '@/lib/auth/is-recovery-sign-in'
import { readVerifiedClaims } from '@/lib/auth/verify-session-user'
import { ResetPasswordForm } from './_components/reset-password-form'

export default async function ResetPasswordPage() {
  const supabase = await createServerSupabaseClient()
  const claims = await readVerifiedClaims(supabase)
  if (!isRecoverySignIn(claims)) {
    redirect(claims ? '/?error=reset_expired' : '/')
  }

  return (
    <AuthShell subtitle="Password reset">
      <ResetPasswordForm minutes={RECOVERY_SIGN_IN_SECONDS / 60} />
    </AuthShell>
  )
}
