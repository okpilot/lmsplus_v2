import type { AuthError } from '@supabase/supabase-js'
import { afterPageLoad } from '@/lib/utils/after-page-load'
import { withTimeout } from '@/lib/utils/with-timeout'

export type FailureKind = 'offline' | 'signed-out' | 'server'

type Decision = FailureKind | 'unknown'

export const PROBE_TIMEOUT_MS = 3000

const SIGNED_OUT_CODES = new Set([
  'refresh_token_not_found',
  'refresh_token_already_used',
  'invalid_grant',
  'session_not_found',
])

function isSignedOutError(error: AuthError): boolean {
  if (error.name === 'AuthSessionMissingError') return true
  if (error.status === 401 || error.status === 403) return true
  return error.code !== undefined && SIGNED_OUT_CODES.has(error.code)
}

function classifyAuthError(error: AuthError): Decision {
  if (error.status === 0) return 'offline'
  // The Auth server answered with a 5xx: the link is up, so this is undecided, not offline.
  if (error.name === 'AuthRetryableFetchError') return 'unknown'
  return isSignedOutError(error) ? 'signed-out' : 'server'
}

// Kept out of the first-load bundle; warmed after page load so a failure can be probed offline.
let auth: ReturnType<typeof importAuth> | null = null

function importAuth() {
  return Promise.all([import('@repo/db/client'), import('@/lib/auth/is-password-sign-in')])
}

function loadAuth() {
  auth ??= importAuth().catch((error: unknown) => {
    auth = null
    throw error
  })
  return auth
}

if (typeof window !== 'undefined') {
  afterPageLoad(() => {
    loadAuth().catch(() => {})
  })
}

async function probe(): Promise<Decision> {
  const mods = await loadAuth().catch((error: unknown) => {
    console.warn('[classify-failure] auth client failed to load (best-effort):', error)
    return null
  })
  if (!mods) return 'unknown'
  const [client, signIn] = mods
  const supabase = client.createClient()
  const { data, error } = await supabase.auth.getUser()
  if (error) return classifyAuthError(error)
  if (!data.user) return 'signed-out'
  const claims = await supabase.auth.getClaims()
  if (claims.error) return classifyAuthError(claims.error)
  return signIn.isPasswordSignIn(claims.data?.claims ?? null) ? 'server' : 'signed-out'
}

/**
 * An undecided probe (timeout, Auth 5xx, no auth client) gives 'server' when `responded`, else
 * 'offline': a request that the server answered is not sent again, and SIGN_IN from the server alone
 * does not sign the student out.
 * `thrown`: pass it only on the first attempts. A failed `fetch` throws a TypeError, but a bug in the
 * client can throw one too, and the resend would then never end.
 * `responded`: the server returned a value, or the error is not a TypeError or an AbortError.
 */
export async function classifyFailure(thrown?: unknown, responded = false): Promise<FailureKind> {
  if (thrown instanceof TypeError) return 'offline'
  const kind = await decide()
  if (kind === 'unknown') return responded ? 'server' : 'offline'
  return kind
}

/** True only on definite evidence the link is down (offline browser or auth fetch failure). */
export async function linkIsDown(): Promise<boolean> {
  return (await decide()) === 'offline'
}

async function decide(): Promise<Decision> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline'
  const guarded = probe().catch((err): Decision => {
    console.warn('[classify-failure] auth probe threw (best-effort):', err)
    return 'server'
  })
  return withTimeout<Decision>(guarded, PROBE_TIMEOUT_MS, 'unknown')
}
