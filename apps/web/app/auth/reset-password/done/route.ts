import { redirect } from 'next/navigation'
import { clearRecoveryPendingCookie } from '@/lib/auth/recovery-pending-cookie'

export async function GET() {
  await clearRecoveryPendingCookie()
  // Writes the login record of a signed-in person. Sends a signed-out person to `/`.
  redirect('/auth/login-complete')
}
