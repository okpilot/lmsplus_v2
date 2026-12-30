import { createServerSupabaseClient } from '@repo/db/server'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { pathWithNext, safeNextPath } from '@/lib/auth/safe-next-path'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { acceptedVersions } from '@/lib/consent/accepted-versions'
import { buildConsentCookieValue, isPreviousConsentValue } from '@/lib/consent/check-consent'
import { setConsentCookie } from '@/lib/consent/consent-cookie'
import { mustNotInterrupt } from '@/lib/consent/consent-gate'
import { CONSENT_COOKIE, type ConsentVersions } from '@/lib/consent/versions'
import { checkExamBlockGate } from '@/lib/exam/exam-block-gate'

/** True when the proxy refuses `pathname` with the cookie that the request already has. */
function isRefused(opts: {
  request: NextRequest
  pathname: string
  userId: string
  versions: ConsentVersions
}): boolean {
  const { request, pathname, userId, versions } = opts
  const value = buildConsentCookieValue(userId, versions)
  return (
    !mustNotInterrupt(pathname) &&
    isPreviousConsentValue(value, userId) &&
    request.cookies.get(CONSENT_COOKIE)?.value === value
  )
}

function redirectToConsent(request: NextRequest, next: string | null): NextResponse {
  return NextResponse.redirect(new URL(pathWithNext('/consent', next), request.url))
}

/**
 * The proxy sends a request here when its consent cookie is missing, old or of another user. A user
 * with consent in the database gets a new cookie and goes on; the others go to /consent.
 * With only the pair before the current one, a request that already has the cookie of that pair
 * goes to the open internal exam, or else to /consent. It goes on when the proxy accepts that
 * cookie for its page: another tab can get the cookie while the request is on its way.
 */
export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return NextResponse.redirect(new URL('/', request.url))

  const next = safeNextPath(new URL(request.url).searchParams.get('next'))
  const destination = new URL(next ?? '/app/dashboard', request.url)
  const { pathname } = destination

  const versions = await acceptedVersions(supabase)
  if (!versions) return redirectToConsent(request, next)

  if (isRefused({ request, pathname, userId: user.id, versions })) {
    const examRedirect = await checkExamBlockGate({
      method: request.method,
      pathname,
      supabase,
      requestUrl: request.url,
      redirectWithCookies: (url) => NextResponse.redirect(url),
    })
    return examRedirect ? new NextResponse(null, examRedirect) : redirectToConsent(request, next)
  }

  const redirectResponse = NextResponse.redirect(destination)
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
