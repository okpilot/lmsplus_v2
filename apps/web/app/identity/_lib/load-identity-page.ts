import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { getCallerProfile } from '@/lib/auth/get-caller-profile'
import { readIdentityStep } from '@/lib/auth/identity-step'
import { requireAuthUser } from '@/lib/auth/require-auth-user'
import { checkConsentStatus } from '@/lib/consent/check-consent'

/**
 * Opens the step only for a signed-in student who has to take it; redirects everybody else.
 * Returns the stored name only: the date that staff entered must not reach the page.
 */
export async function loadIdentityPage(): Promise<{ name: string | null }> {
  const user = await requireAuthUser()
  if ((await checkConsentStatus(await createServerSupabaseClient())) === 'required') {
    redirect('/consent')
  }
  if ((await readIdentityStep()) !== 'step') redirect('/app/dashboard')

  const { data, error } = await getCallerProfile(user.id)
  if (error) throw new Error(`Identity step: ${error.message}`)
  return { name: data?.full_name?.trim() || null }
}
