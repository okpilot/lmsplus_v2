import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { isPasswordSignIn } from '@/lib/auth/is-recovery-sign-in'
import { clearRecoveryPendingCookie } from '@/lib/auth/recovery-pending-cookie'
import { readVerifiedClaims } from '@/lib/auth/verify-session-user'

export async function GET() {
  const cookieStore = await cookies()
  const recoveryPending = cookieStore.get('__recovery_pending')?.value === '1'
  await clearRecoveryPendingCookie()
  if (recoveryPending) await signOutUnlessPasswordSignIn()
  // Writes the login record of a signed-in person. Sends a signed-out person to `/`.
  redirect('/auth/login-complete')
}

/** Returns for a password sign-in. In each other case it signs this device out and redirects. */
async function signOutUnlessPasswordSignIn(): Promise<void> {
  const supabase = await createServerSupabaseClient()
  const claims = await readVerifiedClaims(supabase)
  if (isPasswordSignIn(claims)) return
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) console.error('[resetPasswordDone] sign-out failed:', error.code ?? error.name)
  redirect(claims ? '/?error=reset_expired' : '/')
}
