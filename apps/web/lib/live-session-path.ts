const LIVE_SESSION_PATH = '/app/quiz/session'

export const EXAM_RUNNING_PATH = '/app/exam-running'

/**
 * Request header with the path of the page. `proxy.ts` sets it on each request in its matcher.
 * No access decision may use it.
 */
export const REQUEST_PATH_HEADER = 'x-request-path'

/** The page of a running quiz or exam. */
export function isLiveSessionPath(pathname: string): boolean {
  return pathname === LIVE_SESSION_PATH || pathname.startsWith(`${LIVE_SESSION_PATH}/`)
}

/** The page of one exam session that staff supervise, and the pages below it. Not the overview. */
export function isSupervisionPath(pathname: string): boolean {
  return /^\/app\/invigilation\/[^/]+/.test(pathname)
}
