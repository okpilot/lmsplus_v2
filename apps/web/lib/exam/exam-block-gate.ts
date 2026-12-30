import { isSignInEnded } from '@/lib/auth/sign-in-ended'
import { EXAM_RUNNING_PATH } from '@/lib/live-session-path'

/** Paths the gate never looks up: the exam itself, the block screen and staff areas. */
const EXEMPT_PREFIXES = [
  '/app/quiz/session',
  EXAM_RUNNING_PATH,
  '/app/admin',
  '/app/invigilation',
] as const

/** Upper bound for the lookup: a slow database must not hold the page. */
const LIVE_EXAM_LOOKUP_TIMEOUT_MS = 2000

type LookupResult = { data: unknown; error: { message: string; code?: string } | null }
type LookupCall = { abortSignal: (signal: AbortSignal) => PromiseLike<LookupResult> }

function isExempt(pathname: string): boolean {
  return EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

/**
 * Sends a student with a live internal exam from any `/app` page to `/app/exam-running`. Returns
 * the redirect, or `null` to go on. Not the security boundary: the database closes the reads.
 *
 * A lookup that the database refuses for an ended sign-in goes to the sign-out address.
 *
 * Only GET and HEAD: a redirected Server Action POST sends an action id that the target does not
 * have. Every other lookup error or timeout is logged and the request passes.
 */
export async function checkExamBlockGate(opts: {
  method: string
  pathname: string
  supabase: { rpc: (fn: 'get_live_internal_exam') => LookupCall }
  requestUrl: string
  redirectWithCookies: (url: URL) => Response
}): Promise<Response | null> {
  const { method, pathname, supabase, requestUrl, redirectWithCookies } = opts

  if (method !== 'GET' && method !== 'HEAD') return null
  if (isExempt(pathname)) return null

  let live: boolean
  try {
    const { data, error } = await supabase
      .rpc('get_live_internal_exam')
      .abortSignal(AbortSignal.timeout(LIVE_EXAM_LOOKUP_TIMEOUT_MS))
    if (isSignInEnded(error)) return redirectWithCookies(new URL('/auth/signout', requestUrl))
    if (error) {
      console.error(`[examBlockGate] lookup error: ${error.message}`)
      return null
    }
    if (!Array.isArray(data)) {
      console.error(`[examBlockGate] unexpected payload: ${typeof data}`)
      return null
    }
    live = data.length > 0
  } catch (error) {
    console.error(
      `[examBlockGate] lookup failed: ${error instanceof Error ? error.message : String(error)}`,
    )
    return null
  }

  return live ? redirectWithCookies(new URL(EXAM_RUNNING_PATH, requestUrl)) : null
}
