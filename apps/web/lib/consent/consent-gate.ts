import { buildConsentCookieValue, isPreviousConsentValue } from '@/lib/consent/check-consent'
import { EXAM_RUNNING_PATH, isLiveSessionPath, isSupervisionPath } from '@/lib/live-session-path'

/**
 * Runs the consent gate for an authenticated `/app` request. Extracted out of
 * `proxy.ts` — pure gate logic, no
 * proxy-specific cookie/header plumbing.
 *
 * A cookie not bound to THIS user's id (missing, stale version, or another
 * user's cookie left on a shared browser) is sent to `/auth/consent-refresh`,
 * which re-derives from DB state instead of always showing `/consent` again.
 *
 * The value of the version before passes on the page of a running quiz or exam, on
 * `/app/exam-running` and on the page of one exam session that staff supervise, for each method:
 * a new notice does not interrupt them.
 *
 * Returns a Response to return immediately from the proxy, or `null` to fall
 * through to the next gate.
 */
export function checkConsentGate(opts: {
  userId: string
  cookieValue: string | undefined
  pathname: string
  nextPath: string | null
  requestUrl: string
  redirectWithCookies: (url: URL) => Response
}): Response | null {
  const { userId, cookieValue, pathname, nextPath, requestUrl, redirectWithCookies } = opts

  if (cookieValue === buildConsentCookieValue(userId)) return null
  const mustNotInterrupt =
    isLiveSessionPath(pathname) || pathname === EXAM_RUNNING_PATH || isSupervisionPath(pathname)
  if (mustNotInterrupt && isPreviousConsentValue(cookieValue, userId)) return null

  const url = new URL('/auth/consent-refresh', requestUrl)
  if (nextPath) url.searchParams.set('next', nextPath)
  return redirectWithCookies(url)
}
