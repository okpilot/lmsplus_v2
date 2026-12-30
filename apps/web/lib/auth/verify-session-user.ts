import type { SupabaseClient } from '@supabase/supabase-js'
import { BUILD_JWKS } from './build-jwks'

export type SessionUser = { id: string; email: string | null }

/** The auth surface this helper needs; the server and middleware clients both satisfy it. */
type AuthClient = {
  auth: Pick<SupabaseClient['auth'], 'getClaims'>
}

/**
 * The caller's identity, or null without a valid session. `getClaims()` reads the cookie session
 * and refreshes an expiring token. For an asymmetric signing key it checks the signature locally:
 * with the JWKS from the build, else with a JWKS that it fetches and keeps for 10 minutes. In all
 * other cases (symmetric key, unknown `kid`, no WebCrypto) it calls `getUser`.
 * A local check does not see a revoked session until the access token expires. It does not see a
 * revoked signing key of the build JWKS until the next deploy.
 */
export async function verifySessionUser(supabase: AuthClient): Promise<SessionUser | null> {
  try {
    const { data: verified, error: claimsError } = await (BUILD_JWKS
      ? supabase.auth.getClaims(undefined, { jwks: BUILD_JWKS })
      : supabase.auth.getClaims())
    if (claimsError) {
      console.error(
        '[verifySessionUser] getClaims failed:',
        claimsError.code ?? claimsError.name,
        claimsError.status,
      )
      return null
    }
    if (!verified) return null
    const { sub, email, role, is_anonymous } = verified.claims
    if (role !== 'authenticated' || is_anonymous === true) return null
    if (typeof sub !== 'string' || sub === '') return null
    return { id: sub, email: typeof email === 'string' ? email : null }
  } catch (err) {
    console.error('[verifySessionUser] getClaims failed:', err instanceof Error ? err.message : err)
    return null
  }
}
