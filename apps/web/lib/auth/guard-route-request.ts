import { buildConsentCookieValue, isPreviousConsentValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import { type SessionUser, verifySessionUser } from './verify-session-user'

type CookieStore = { get(name: string): { value: string } | undefined }
type Supabase = Parameters<typeof verifySessionUser>[0]

type GuardOptions = {
  /** For the requests of a running quiz or exam: a new notice must not interrupt them. */
  acceptPreviousConsent?: boolean
}

type Guard = { ok: true; user: SessionUser } | { ok: false; response: Response }

export const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

function deny(status: 401 | 403, error: string): Guard {
  return { ok: false, response: Response.json({ error }, { status, headers: NO_STORE }) }
}

/** The 401/403 gates `proxy.ts` applies to `/app/*` by redirect, as JSON for Route Handlers outside its matcher. */
export async function guardRouteRequest(
  supabase: Supabase,
  cookieStore: CookieStore,
  options: GuardOptions = {},
): Promise<Guard> {
  const user = await verifySessionUser(supabase)
  if (!user) return deny(401, 'unauthenticated')
  if (cookieStore.get('__recovery_pending')?.value === '1') return deny(403, 'recovery_pending')
  const consent = cookieStore.get(CONSENT_COOKIE)?.value
  const accepted =
    consent === buildConsentCookieValue(user.id) ||
    (options.acceptPreviousConsent === true && isPreviousConsentValue(consent, user.id))
  if (!accepted) return deny(403, 'consent_required')
  return { ok: true, user }
}

/** PostgREST/RPC signals that the JWT is missing or expired. */
export function isUnauthenticatedError(error: { message: string; code?: string }): boolean {
  return (
    error.message === 'not_authenticated' || error.code === 'PGRST301' || error.code === 'PGRST303'
  )
}
