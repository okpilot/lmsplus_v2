import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { getCallerProfile } from '@/lib/auth/get-caller-profile'
import { readIdentityStep } from '@/lib/auth/identity-step'
import { requireAuthUser } from '@/lib/auth/require-auth-user'
import { pathWithNext } from '@/lib/auth/safe-next-path'
import { checkConsentStatus } from '@/lib/consent/check-consent'

/**
 * Opens the step only for a signed-in student who has to take it; redirects everybody else.
 * `next` is the checked page to open after the step.
 * Returns the stored name only: the date that staff entered must not reach the page.
 */
export async function loadIdentityPage(next: string | null): Promise<{ name: string | null }> {
  const user = await requireAuthUser()
  if ((await checkConsentStatus(await createServerSupabaseClient())) === 'required') {
    redirect(pathWithNext('/consent', next))
  }
  if ((await readIdentityStep()) !== 'step') redirect(next ?? '/app/dashboard')

  const { data, error } = await getCallerProfile(user.id)
  if (error) throw new Error(`Identity step: ${error.message}`)
  return { name: data?.full_name?.trim() || null }
}
