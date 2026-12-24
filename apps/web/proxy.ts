import { createMiddlewareSupabaseClient } from '@repo/db/middleware'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { isPreviousConsentValue } from '@/lib/consent/check-consent'
import { checkConsentGate } from '@/lib/consent/consent-gate'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import { checkExamBlockGate } from '@/lib/exam/exam-block-gate'
import { REQUEST_PATH_HEADER } from '@/lib/live-session-path'

/** Sets `next` on a redirect target when a validated path is present, otherwise leaves the URL bare. */
function withNext(url: URL, next: string | null): URL {
  if (next) url.searchParams.set('next', next)
  return url
}

// next.config.ts `headers()` does NOT apply to non-routed responses
// emitted from Edge Middleware (3xx redirects, 4xx/5xx errors). Mirror
// the static security headers onto each response this file BUILDS. Every
// redirect exit funnels through `redirectWithCookies`, which calls this
// once on their behalf. Keep that funnel — a
// hand-built NextResponse that returns without calling this ships with no
// CSP and no HSTS.
function applySecurityHeaders(res: NextResponse): void {
  res.headers.set('X-DNS-Prefetch-Control', 'on')
  res.headers.set('X-Frame-Options', 'DENY')
  res.headers.set('X-Content-Type-Options', 'nosniff')
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload')
  // Minimal hardened CSP for non-routed responses. No scripts execute on a
  // 3xx/4xx/5xx, so we lock default-src down to 'none' and keep
  // frame-ancestors aligned with the routed-response CSP in next.config.ts.
  res.headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
}

// @supabase/ssr writes anti-cache headers (Cache-Control/Expires/Pragma) onto the
// pass-through response when it refreshes auth cookies. Redirect and error exits build
// fresh NextResponse objects, so forward those headers too — otherwise a CDN/edge could
// cache a Set-Cookie-bearing redirect and replay one user's session token to another.
const ANTI_CACHE_HEADERS = ['cache-control', 'expires', 'pragma'] as const
function forwardAntiCacheHeaders(source: NextResponse, target: NextResponse): void {
  for (const name of ANTI_CACHE_HEADERS) {
    const value = source.headers.get(name)
    if (value !== null) target.headers.set(name, value)
  }
}

type ProxySupabase = ReturnType<typeof createMiddlewareSupabaseClient>['supabase']
type Redirect = (url: URL) => Response

function makeRedirectWithCookies(response: NextResponse): Redirect {
  return (url) => {
    const redirect = NextResponse.redirect(url)
    for (const cookie of response.cookies.getAll()) {
      redirect.cookies.set(cookie)
    }
    forwardAntiCacheHeaders(response, redirect)
    applySecurityHeaders(redirect)
    return redirect
  }
}

type GateInput = {
  request: NextRequest
  supabase: ProxySupabase
  user: { id: string } | null
  redirectWithCookies: Redirect
}

/** Recovery sessions can only access /auth/reset-password — block everything else. */
function recoveryGate({ request, user, redirectWithCookies }: GateInput): Response | null {
  const recoveryPending = request.cookies.get('__recovery_pending')?.value === '1'
  if (recoveryPending && user) {
    return redirectWithCookies(new URL('/auth/reset-password', request.url))
  }
  return null
}

/** Protect /app/* routes — redirect to login, carrying the requested path so login can return to it. */
function authGate({ request, user, redirectWithCookies }: GateInput): Response | null {
  if (!request.nextUrl.pathname.startsWith('/app') || user) return null
  const next = safeNextPath(request.nextUrl.pathname + request.nextUrl.search)
  return redirectWithCookies(withNext(new URL('/', request.url), next))
}

function consentGate({ request, user, redirectWithCookies }: GateInput): Response | null {
  const { pathname, search } = request.nextUrl
  if (!pathname.startsWith('/app') || !user) return null
  return checkConsentGate({
    userId: user.id,
    cookieValue: request.cookies.get(CONSENT_COOKIE)?.value,
    pathname,
    nextPath: safeNextPath(pathname + search),
    requestUrl: request.url,
    redirectWithCookies,
  })
}

async function examGate({
  request,
  supabase,
  user,
  redirectWithCookies,
}: GateInput): Promise<Response | null> {
  const { pathname } = request.nextUrl
  if (!pathname.startsWith('/app') || !user) return null
  return checkExamBlockGate({
    method: request.method,
    pathname,
    supabase,
    requestUrl: request.url,
    redirectWithCookies,
  })
}

/**
 * With the consent to the version before, the exam gate runs first: a student with an open
 * internal exam goes to the exam, not to the new notice.
 */
async function consentAndExamGate(input: GateInput): Promise<Response | null> {
  const cookieValue = input.request.cookies.get(CONSENT_COOKIE)?.value
  if (input.user && isPreviousConsentValue(cookieValue, input.user.id)) {
    return (await examGate(input)) ?? consentGate(input)
  }
  return consentGate(input) ?? (await examGate(input))
}

/**
 * Redirect authenticated users away from the login page to the dashboard, or to the path they
 * originally requested (e.g. from an emailed /app/... link). Error messages (e.g. expired
 * recovery links) are preserved.
 */
function loginPageGate({ request, user, redirectWithCookies }: GateInput): Response | null {
  const { pathname, searchParams } = request.nextUrl
  if (pathname !== '/' || !user || searchParams.has('error')) return null
  const next = safeNextPath(searchParams.get('next'))
  return redirectWithCookies(new URL(next ?? '/app/dashboard', request.url))
}

/**
 * Sets the path header, then creates the client. In this order: the client copies the request
 * headers when it builds the response. A value from the browser is replaced.
 */
function createProxyClient(request: NextRequest) {
  request.headers.set(REQUEST_PATH_HEADER, request.nextUrl.pathname)
  // Cast needed: @playwright/test causes a duplicate next.js install with incompatible internal types
  return createMiddlewareSupabaseClient(
    request as unknown as Parameters<typeof createMiddlewareSupabaseClient>[0],
  )
}

export async function proxy(request: NextRequest): Promise<Response> {
  const { supabase, response } = createProxyClient(request)

  // Verified identity — getClaims (via the helper) calls getSession, which refreshes an expiring token. Must be the
  // first call after client creation; a null user is unauthenticated, the proxy must not crash.
  const user = await verifySessionUser(supabase)

  // Expire a leftover legacy deployment-pin cookie; nothing sets one any more.
  if (request.cookies.has('__vdpl')) response.cookies.delete('__vdpl')

  const input: GateInput = {
    request,
    supabase,
    user,
    redirectWithCookies: makeRedirectWithCookies(response),
  }

  // Order matters: recovery, auth, consent, exam block, login page.
  return (
    recoveryGate(input) ??
    authGate(input) ??
    (await consentAndExamGate(input)) ??
    loginPageGate(input) ??
    response
  )
}

export const config = {
  matcher: [
    '/',
    '/app/:path*',
    '/auth/login-complete',
    '/auth/set-password',
    '/auth/consent-refresh',
    '/consent',
    '/identity',
  ],
}
