import { isLiveSessionPath } from './live-session-path'

const STALE_MESSAGE =
  /module factory is not available|Loading chunk .+ failed|Failed to load chunk|Failed to fetch dynamically imported module|Importing a module script failed/i
const RELOAD_KEY = 'lmsplus:stale-reload-at'
const MIN_PAGE_AGE_MS = 60_000

export function isStaleDeploymentError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { name, message } = error as { name?: unknown; message?: unknown }
  if (name === 'ChunkLoadError') return true
  return typeof message === 'string' && STALE_MESSAGE.test(message)
}

/**
 * Reloads the page. After the first automatic reload in a tab, only a page that is at least 60 s old
 * by its own stopwatch reloads again.
 */
export function reloadOnceForStaleDeployment(): boolean {
  if (isLiveSessionPath(window.location.pathname)) return false
  if (!window.navigator.onLine) return false
  try {
    const isMarked = window.sessionStorage.getItem(RELOAD_KEY) === '1'
    if (isMarked && performance.now() < MIN_PAGE_AGE_MS) return false
    window.sessionStorage.setItem(RELOAD_KEY, '1')
  } catch {
    return false
  }
  window.location.reload()
  return true
}
