import type { createServerSupabaseClient } from '@repo/db/server'
import { checkConsentStatus } from '@/lib/consent/check-consent'
import { CONSENT_VERSION_PAIRS, type ConsentVersions } from '@/lib/consent/versions'

type ServerSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>

/** The newest pair that the user accepted: the current one, else the one before; null = neither. */
export async function acceptedVersions(supabase: ServerSupabase): Promise<ConsentVersions | null> {
  for (const versions of CONSENT_VERSION_PAIRS.slice(-2).reverse()) {
    if ((await checkConsentStatus(supabase, versions)) === 'satisfied') return versions
  }
  return null
}
