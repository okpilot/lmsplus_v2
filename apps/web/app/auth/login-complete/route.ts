import { createServerSupabaseClient } from '@repo/db/server'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { isSessionExpiredAuthError } from '@/lib/auth/is-session-expired-error'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import { acceptedVersions } from '@/lib/consent/accepted-versions'
import { setConsentCookie } from '@/lib/consent/consent-cookie'

/** The proxy keeps a person who has a session on the login page only when `error` is present. */
function loginPageUrl(request: NextRequest, authFailed: boolean, next: string | null): URL {
  const url = new URL('/', request.url)
  if (!authFailed) return url
  url.searchParams.set('error', 'profile_lookup_failed')
  if (next) url.searchParams.set('next', next)
  return url
}

export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  const next = safeNextPath(new URL(request.url).searchParams.get('next'))
  const authFailed = !!authError && !isSessionExpiredAuthError(authError)
  if (authFailed) console.error('[login-complete] getUser failed:', authError.message)
  if (!user) return NextResponse.redirect(loginPageUrl(request, authFailed, next))

  // Best-effort audit — don't block login if it fails
  const { error } = await supabase.rpc('record_login')
  if (error) console.error('[login-complete] record_login RPC failed:', error.message)

  const versions = await acceptedVersions(supabase)
  if (!versions) {
    const consentUrl = new URL('/consent', request.url)
    if (next) consentUrl.searchParams.set('next', next)
    return NextResponse.redirect(consentUrl)
  }

  // The cookie skips the DB checks of the proxy. With the pair before the current one, the proxy
  // decides between the running exam and the new notice.
  const dashboardUrl = new URL(next ?? '/app/dashboard', request.url)
  const redirectResponse = NextResponse.redirect(dashboardUrl)
  setConsentCookie(redirectResponse.cookies, user.id, versions)
  return redirectResponse
}
