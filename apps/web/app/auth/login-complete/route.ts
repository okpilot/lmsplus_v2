import { createServerSupabaseClient } from '@repo/db/server'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import { checkConsentStatus } from '@/lib/consent/check-consent'
import { setConsentCookie } from '@/lib/consent/consent-cookie'
import { CONSENT_VERSION_PAIRS, type ConsentVersions } from '@/lib/consent/versions'

type ServerSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>

/** The newest pair that the user accepted: the current one, else the one before; null = neither. */
async function acceptedVersions(supabase: ServerSupabase): Promise<ConsentVersions | null> {
  for (const versions of CONSENT_VERSION_PAIRS.slice(-2).reverse()) {
    if ((await checkConsentStatus(supabase, versions)) === 'satisfied') return versions
  }
  return null
}

export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(new URL('/', request.url))

  const next = safeNextPath(new URL(request.url).searchParams.get('next'))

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
