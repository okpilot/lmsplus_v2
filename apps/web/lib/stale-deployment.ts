import { isLiveSessionPath } from './live-session-path'

const STALE_MESSAGE =
  /module factory is not available|Loading chunk .+ failed|Failed to load chunk|Failed to fetch dynamically imported module|Importing a module script failed/i
const RELOAD_KEY = 'lmsplus:stale-reload-at'

export function isStaleDeploymentError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { name, message } = error as { name?: unknown; message?: unknown }
  if (name === 'ChunkLoadError') return true
  return typeof message === 'string' && STALE_MESSAGE.test(message)
}

/** At most one automatic reload in a tab for each build. */
export function reloadOnceForStaleDeployment(): boolean {
  if (isLiveSessionPath(window.location.pathname)) return false
  if (!window.navigator.onLine) return false
  try {
    // Next inlines the literal `process.env.NEXT_DEPLOYMENT_ID` on Vercel.
    const build = process.env.NEXT_DEPLOYMENT_ID || '1'
    if (window.sessionStorage.getItem(RELOAD_KEY) === build) return false
    window.sessionStorage.setItem(RELOAD_KEY, build)
  } catch {
    return false
  }
  window.location.reload()
  return true
}
