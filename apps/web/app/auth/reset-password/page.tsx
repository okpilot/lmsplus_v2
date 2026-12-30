import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { AuthShell } from '@/components/auth/auth-shell'
import { isRecoverySignIn } from '@/lib/auth/is-recovery-sign-in'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { ResetPasswordForm } from './_components/reset-password-form'

export default async function ResetPasswordPage() {
  const cookieStore = await cookies()
  const recoveryPending = cookieStore.get('__recovery_pending')?.value === '1'

  if (!recoveryPending) {
    redirect('/')
  }

  // No redirect without a session: the action signs the person out, and this page renders again
  // under its success message. The gate sends a signed-in person with the cookie from `/` back
  // here, so `done` clears the cookie.
  const supabase = await createServerSupabaseClient()
  if ((await verifySessionUser(supabase)) && !(await isRecoverySignIn(supabase))) {
    redirect('/auth/reset-password/done')
  }

  return (
    <AuthShell subtitle="Password reset">
      <ResetPasswordForm />
    </AuthShell>
  )
}
