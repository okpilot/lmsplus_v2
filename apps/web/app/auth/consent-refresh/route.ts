import { createServerSupabaseClient } from '@repo/db/server'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { acceptedVersions } from '@/lib/consent/accepted-versions'
import { buildConsentCookieValue, isPreviousConsentValue } from '@/lib/consent/check-consent'
import { setConsentCookie } from '@/lib/consent/consent-cookie'
import { CONSENT_COOKIE, type ConsentVersions } from '@/lib/consent/versions'

/** True when the proxy has already refused the cookie that `versions` gives: a new one loops. */
function isRefused(request: NextRequest, userId: string, versions: ConsentVersions): boolean {
  const value = buildConsentCookieValue(userId, versions)
  return (
    isPreviousConsentValue(value, userId) && request.cookies.get(CONSENT_COOKIE)?.value === value
  )
}

/**
 * The proxy sends a request here when its consent cookie is missing, old or of another user. A user
 * with consent in the database gets a new cookie and goes on; the others go to /consent.
 * With only the pair before the current one, the proxy decides once between the running exam and
 * the new notice; a request that comes back with that cookie goes to /consent.
 */
export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return NextResponse.redirect(new URL('/', request.url))

  const next = safeNextPath(new URL(request.url).searchParams.get('next'))

  const versions = await acceptedVersions(supabase)
  if (!versions || isRefused(request, user.id, versions)) {
    const consentUrl = new URL('/consent', request.url)
    if (next) consentUrl.searchParams.set('next', next)
    return NextResponse.redirect(consentUrl)
  }

  const dashboardUrl = new URL(next ?? '/app/dashboard', request.url)
  const redirectResponse = NextResponse.redirect(dashboardUrl)
  setConsentCookie(redirectResponse.cookies, user.id, versions)
  return redirectResponse
}

/**
 * The redirect of the proxy is a 307, which keeps the method: a Server Action POST from an `/app`
 * page with an old cookie arrives here as a POST. Without this export it gets a 405. With it, the
 * 307 back to `next` sends the POST again with the new cookie.
 */
// biome-ignore lint/plugin: auth handler (R5 exception)
export const POST = GET
