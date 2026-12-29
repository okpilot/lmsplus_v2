import { buildConsentCookieValue, isPreviousConsentValue } from '@/lib/consent/check-consent'
import { EXAM_RUNNING_PATH, isLiveSessionPath, isSupervisionPath } from '@/lib/live-session-path'

/** True for a page where the consent to the version before is enough: a new notice waits. */
export function mustNotInterrupt(pathname: string): boolean {
  return (
    isLiveSessionPath(pathname) || pathname === EXAM_RUNNING_PATH || isSupervisionPath(pathname)
  )
}

/**
 * The consent gate of the proxy for a signed-in `/app` request. Returns the redirect, or `null` to
 * go on to the next gate.
 *
 * A cookie that is missing, old or of another user goes to `/auth/consent-refresh`, which reads the
 * consent from the database before it shows `/consent`.
 *
 * The cookie of the version before still passes, for each method, on the page of a running quiz or
 * exam, on `/app/exam-running` and on the page of one exam session that staff supervise: a new
 * notice does not interrupt them.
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
  if (mustNotInterrupt(pathname) && isPreviousConsentValue(cookieValue, userId)) return null

  const url = new URL('/auth/consent-refresh', requestUrl)
  if (nextPath) url.searchParams.set('next', nextPath)
  return redirectWithCookies(url)
}
