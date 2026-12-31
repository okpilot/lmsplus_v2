import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { AuthShell } from '@/components/auth/auth-shell'
import { Link } from '@/components/ui/link'
import { isPasswordSignIn } from '@/lib/auth/is-password-sign-in'
import { isRecoverySignIn, RECOVERY_SIGN_IN_SECONDS } from '@/lib/auth/is-recovery-sign-in'
import { readVerifiedClaims } from '@/lib/auth/verify-session-user'
import { ResetPasswordForm } from './_components/reset-password-form'

export default async function ResetPasswordPage() {
  const supabase = await createServerSupabaseClient()
  const claims = await readVerifiedClaims(supabase)
  if (isPasswordSignIn(claims)) return <AlreadySignedIn />
  if (!isRecoverySignIn(claims)) {
    // A page cannot delete cookies, so the sign-out route ends the old sign-in.
    redirect(claims ? '/auth/signout' : '/')
  }

  return (
    <AuthShell subtitle="Password reset">
      <ResetPasswordForm minutes={RECOVERY_SIGN_IN_SECONDS / 60} />
    </AuthShell>
  )
}

function AlreadySignedIn() {
  return (
    <AuthShell subtitle="Password reset">
      <div className="space-y-4 text-center">
        <p className="text-body text-muted-foreground">
          You are already signed in. Your password was not changed here. You can change it in
          Settings.
        </p>
        <Link href="/app/settings" tone="primary" className="inline-block text-label">
          Go to Settings
        </Link>
      </div>
    </AuthShell>
  )
}
