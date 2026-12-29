import { withSentryConfig } from '@sentry/nextjs/config'
import type { NextConfig } from 'next'
import { PHASE_PRODUCTION_BUILD } from 'next/constants'
import { fetchBuildJwks } from './lib/auth/fetch-build-jwks'

const isDev = process.env.NODE_ENV !== 'production'
function isLocalHttpSupabaseUrl(raw: string | undefined): boolean {
  if (!raw) return false
  try {
    const { protocol, hostname } = new URL(raw)
    return protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1')
  } catch {
    return false
  }
}

// Allow http localhost / 127.0.0.1 in production builds that target local Supabase (E2E CI)
const isLocalSupabase = isLocalHttpSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
const allowLocal = isDev || isLocalSupabase

const securityHeaders = [
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  // DENY, not SAMEORIGIN: a browser that ignores the CSP then still gets the same rule as
  // "frame-ancestors 'none'" below.
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: https://*.supabase.co${allowLocal ? ' http://localhost:* http://127.0.0.1:*' : ''}`,
      "font-src 'self'",
      `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.ingest.sentry.io https://*.ingest.de.sentry.io${allowLocal ? ' http://localhost:* http://127.0.0.1:* ws://localhost:*' : ''}`,
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  },
]

const nextConfig: NextConfig = {
  devIndicators: { position: 'bottom-right' },
  poweredByHeader: false,
  experimental: { agentUpgrade: false },
  // lib/docs/pages.ts reads content/docs at runtime.
  outputFileTracingIncludes: {
    '/app/docs': ['./content/docs/**/*'],
    '/app/docs/*': ['./content/docs/**/*'],
  },
  async headers() {
    return [
      { source: '/(.*)', headers: securityHeaders },
      // Later matching entry wins for a repeated key. The set-password URL carries
      // a one-time token hash, so it must never reach another origin via Referer.
      { source: '/auth/set-password', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    ]
  },
}

const sentryOptions = {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  tunnelRoute: '/monitoring',
  sourcemaps: {
    filesToDeleteAfterUpload: ['.next/static/**/*.map'],
  },
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
  },
}

/** Fetches the JWKS once per build: the result (even '') and a marker are kept in process.env, which later config loads and forked build workers inherit; a JWKS set before the build is replaced unless SUPABASE_BUILD_JWKS_FETCHED=1 is set with it. */
async function buildJwks(phase: string): Promise<string> {
  if (phase !== PHASE_PRODUCTION_BUILD) return ''
  const fetched =
    process.env.SUPABASE_BUILD_JWKS_FETCHED === '1' && process.env.SUPABASE_BUILD_JWKS !== undefined
  if (!fetched) {
    process.env.SUPABASE_BUILD_JWKS = await fetchBuildJwks(process.env.NEXT_PUBLIC_SUPABASE_URL)
    process.env.SUPABASE_BUILD_JWKS_FETCHED = '1'
  }
  return process.env.SUPABASE_BUILD_JWKS ?? ''
}

export default async function config(phase: string) {
  const env = { SUPABASE_BUILD_JWKS: await buildJwks(phase) }
  return withSentryConfig({ ...nextConfig, env }, sentryOptions)
}
