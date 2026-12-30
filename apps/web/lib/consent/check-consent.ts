import type { createServerSupabaseClient } from '@repo/db/server'
import { redirectIfSignInEnded } from '@/lib/auth/sign-in-ended'
import {
  CONSENT_VERSION_PAIRS,
  type ConsentVersions,
  CURRENT_PRIVACY_VERSION,
  CURRENT_TOS_VERSION,
} from '@/lib/consent/versions'

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

const CURRENT: ConsentVersions = { tos: CURRENT_TOS_VERSION, privacy: CURRENT_PRIVACY_VERSION }

/** Redirects when the sign-in has ended. */
export async function checkConsentStatus(
  supabase: ServerSupabaseClient,
  versions: ConsentVersions = CURRENT,
): Promise<'satisfied' | 'required'> {
  // RPC returns TABLE(...) — Supabase JS client delivers this as an array
  const { data, error } = await supabase.rpc('check_consent_status', {
    p_tos_version: versions.tos,
    p_privacy_version: versions.privacy,
  })

  redirectIfSignInEnded(error)
  if (error || !data) return 'required'
  const row = Array.isArray(data) ? data[0] : undefined
  if (row?.has_tos && row?.has_privacy) return 'satisfied'
  return 'required'
}

/** Cookie value bound to a specific user — a value built for one user id never matches for another. */
export function buildConsentCookieValue(
  userId: string,
  versions: ConsentVersions = CURRENT,
): string {
  return `${versions.tos}:${versions.privacy}:${userId}`
}

/** True for the cookie value of this user with the whole pair before the current one. */
export function isPreviousConsentValue(cookieValue: string | undefined, userId: string): boolean {
  const previous = CONSENT_VERSION_PAIRS.at(-2)
  return previous !== undefined && cookieValue === buildConsentCookieValue(userId, previous)
}
