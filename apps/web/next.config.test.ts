/**
 * Tests for next.config.ts — CSP header construction.
 *
 * The `isDev` constant is evaluated at module load time, so each branch
 * requires a fresh module import after setting NODE_ENV via vi.stubEnv +
 * vi.resetModules().
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// withSentryConfigSpy is wrapped in vi.hoisted so the mock factory below (itself
// hoisted above these imports by Vitest) can close over it, and so a test can
// assert it was actually invoked — proving this vi.mock specifier still matches
// the one next.config.ts imports from. If the two specifiers ever drift apart,
// the real @sentry/nextjs SDK loads silently in its place (see the "loads the
// config through the mocked @sentry/nextjs/config withSentryConfig" test below).
const withSentryConfigSpy = vi.hoisted(() => vi.fn((config: unknown) => config))

const fetchBuildJwksSpy = vi.hoisted(() => vi.fn(async (_url: string | undefined) => ''))

vi.mock('./lib/auth/fetch-build-jwks', () => ({ fetchBuildJwks: fetchBuildJwksSpy }))

// Mock @sentry/nextjs/config so withSentryConfig is a passthrough — avoids Sentry
// side effects (webpack plugin init) polluting the test pool.
vi.mock('@sentry/nextjs/config', () => ({
  withSentryConfig: withSentryConfigSpy,
}))

// Helper: load next.config.ts fresh after NODE_ENV and optional env vars have been set.
async function loadConfig(
  nodeEnv: string,
  extraEnv: Record<string, string> = {},
  phase = 'phase-development-server',
) {
  vi.stubEnv('NODE_ENV', nodeEnv)
  for (const [key, value] of Object.entries(extraEnv)) {
    vi.stubEnv(key, value)
  }
  vi.resetModules()
  // Dynamic import picks up the freshly-reset module registry.
  const mod = await import('./next.config')
  const exported = mod.default
  return typeof exported === 'function' ? await exported(phase) : exported
}

function extractCsp(headers: { key: string; value: string }[]): string {
  const entry = headers.find((h) => h.key === 'Content-Security-Policy')
  if (!entry) throw new Error('CSP header not found')
  return entry.value
}

async function getHeaderGroups(nodeEnv: string, extraEnv: Record<string, string> = {}) {
  const config = await loadConfig(nodeEnv, extraEnv)
  if (!config.headers) throw new Error('headers() not defined on config')
  return config.headers()
}

async function getCspForEnv(
  nodeEnv: string,
  extraEnv: Record<string, string> = {},
): Promise<string> {
  const headerGroups = await getHeaderGroups(nodeEnv, extraEnv)
  const group = headerGroups.find((g: { source: string }) => g.source === '/(.*)')
  if (!group) throw new Error('Header group not found')
  return extractCsp(group.headers)
}

describe('next.config — security headers', () => {
  beforeEach(() => {
    vi.resetModules()
    withSentryConfigSpy.mockClear()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  describe('withSentryConfig wiring', () => {
    it('loads the config through the mocked @sentry/nextjs/config withSentryConfig', async () => {
      await loadConfig('production')
      expect(withSentryConfigSpy).toHaveBeenCalledTimes(1)
    })
  })

  describe('CSP in production', () => {
    it('omits unsafe-eval from script-src', async () => {
      const csp = await getCspForEnv('production')
      expect(csp).toContain("script-src 'self' 'unsafe-inline'")
      expect(csp).not.toContain("'unsafe-eval'")
    })

    it('omits localhost and 127.0.0.1 from img-src', async () => {
      const csp = await getCspForEnv('production')
      expect(csp).toContain("img-src 'self' data: blob: https://*.supabase.co")
      expect(csp).not.toContain('http://localhost:*')
      expect(csp).not.toContain('http://127.0.0.1:*')
    })

    it('omits localhost and 127.0.0.1 from connect-src', async () => {
      const csp = await getCspForEnv('production')
      expect(csp).toContain("connect-src 'self' https://*.supabase.co wss://*.supabase.co")
      expect(csp).not.toContain('http://localhost:*')
      expect(csp).not.toContain('http://127.0.0.1:*')
    })

    it('keeps static directives unchanged', async () => {
      const csp = await getCspForEnv('production')
      expect(csp).toContain("default-src 'self'")
      expect(csp).toContain("style-src 'self' 'unsafe-inline'")
      expect(csp).toContain("font-src 'self'")
      expect(csp).toContain("frame-ancestors 'none'")
      const directives = csp.split(';').map((d) => d.trim())
      expect(directives).toContain("object-src 'none'")
      expect(directives).toContain("base-uri 'none'")
      expect(directives).toContain("form-action 'self'")
    })
  })

  describe('CSP in development', () => {
    // unsafe-eval is required in dev for Next.js Fast Refresh / React DevTools.
    // Production CSP omits it — see the "CSP in production" suite above.
    it('includes unsafe-eval in script-src (required for Fast Refresh)', async () => {
      const csp = await getCspForEnv('development')
      expect(csp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'")
    })

    it('includes localhost and 127.0.0.1 in img-src', async () => {
      const csp = await getCspForEnv('development')
      expect(csp).toContain('http://localhost:*')
      expect(csp).toContain('http://127.0.0.1:*')
    })

    it('includes localhost and 127.0.0.1 in connect-src', async () => {
      const csp = await getCspForEnv('development')
      expect(csp).toContain('http://localhost:*')
      expect(csp).toContain('http://127.0.0.1:*')
      expect(csp).toContain('ws://localhost:*')
    })

    it('keeps static directives unchanged', async () => {
      const csp = await getCspForEnv('development')
      expect(csp).toContain("default-src 'self'")
      expect(csp).toContain("style-src 'self' 'unsafe-inline'")
      expect(csp).toContain("font-src 'self'")
      expect(csp).toContain("frame-ancestors 'none'")
    })
  })

  describe('CSP in production with local Supabase URL (E2E CI)', () => {
    // When NEXT_PUBLIC_SUPABASE_URL is http with hostname localhost or 127.0.0.1, production builds
    // targeting a local Supabase instance (e.g., E2E CI) must allow localhost in CSP.
    // This is controlled by the `allowLocal` flag: isDev || isLocalSupabase.

    it('includes localhost and 127.0.0.1 in img-src when Supabase URL is localhost', async () => {
      const csp = await getCspForEnv('production', {
        NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
      })
      expect(csp).toContain('http://localhost:*')
      expect(csp).toContain('http://127.0.0.1:*')
    })

    it('includes localhost and 127.0.0.1 in connect-src when Supabase URL is localhost', async () => {
      const csp = await getCspForEnv('production', {
        NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
      })
      expect(csp).toContain('http://localhost:*')
      expect(csp).toContain('http://127.0.0.1:*')
      expect(csp).toContain('ws://localhost:*')
    })

    it('omits localhost from img-src when Supabase URL is a remote https URL', async () => {
      const csp = await getCspForEnv('production', {
        NEXT_PUBLIC_SUPABASE_URL: 'https://uepvblipahxizozxvwjn.supabase.co',
      })
      expect(csp).not.toContain('http://localhost:*')
      expect(csp).not.toContain('http://127.0.0.1:*')
    })

    it('omits localhost from connect-src when Supabase URL is a remote https URL', async () => {
      const csp = await getCspForEnv('production', {
        NEXT_PUBLIC_SUPABASE_URL: 'https://uepvblipahxizozxvwjn.supabase.co',
      })
      expect(csp).not.toContain('http://localhost:*')
      expect(csp).not.toContain('ws://localhost:*')
    })

    it('omits localhost from img-src when NEXT_PUBLIC_SUPABASE_URL is not set', async () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = undefined as unknown as string
      const csp = await getCspForEnv('production')
      expect(csp).not.toContain('http://localhost:*')
      expect(csp).not.toContain('http://127.0.0.1:*')
    })

    it('omits localhost from connect-src when NEXT_PUBLIC_SUPABASE_URL is not set', async () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = undefined as unknown as string
      const csp = await getCspForEnv('production')
      expect(csp).not.toContain('http://localhost:*')
      expect(csp).not.toContain('ws://localhost:*')
    })
  })

  describe('headers() structure', () => {
    it('does not send the X-Powered-By header', async () => {
      const config = await loadConfig('production')
      expect(config.poweredByHeader).toBe(false)
    })

    it('applies to all routes via /(.*) pattern', async () => {
      const groups = await getHeaderGroups('production')
      expect(groups[0]?.source).toBe('/(.*)')
    })

    it('serves the set-password page with no Referrer-Policy leak, after the global entry', async () => {
      const groups = await getHeaderGroups('production')
      const index = groups.findIndex((g: { source: string }) => g.source === '/auth/set-password')
      expect(index).toBeGreaterThan(0)
      expect(groups[index]?.headers).toEqual([{ key: 'Referrer-Policy', value: 'no-referrer' }])
    })

    it('includes all seven security headers', async () => {
      const groups = await getHeaderGroups('production')
      const keys = groups[0]?.headers.map((h: { key: string }) => h.key)
      expect(keys).toContain('X-DNS-Prefetch-Control')
      expect(keys).toContain('X-Frame-Options')
      expect(keys).toContain('X-Content-Type-Options')
      expect(keys).toContain('Referrer-Policy')
      expect(keys).toContain('Permissions-Policy')
      expect(keys).toContain('Strict-Transport-Security')
      expect(keys).toContain('Content-Security-Policy')
    })

    it('HSTS value includes preload and 2-year max-age', async () => {
      const groups = await getHeaderGroups('production')
      const hsts = groups[0]?.headers.find(
        (h: { key: string }) => h.key === 'Strict-Transport-Security',
      )
      expect(hsts?.value).toBe('max-age=63072000; includeSubDomains; preload')
    })

    it('X-Frame-Options is DENY', async () => {
      const groups = await getHeaderGroups('production')
      const xfo = groups[0]?.headers.find((h: { key: string }) => h.key === 'X-Frame-Options')
      expect(xfo?.value).toBe('DENY')
    })
  })
})

describe('next.config — build-time JWKS', () => {
  const JWKS = '{"keys":[{"kid":"k1","kty":"EC"}]}'

  beforeEach(() => {
    vi.resetAllMocks()
    vi.unstubAllEnvs()
    delete process.env.SUPABASE_BUILD_JWKS
    delete process.env.SUPABASE_BUILD_JWKS_FETCHED
  })

  afterEach(() => {
    delete process.env.SUPABASE_BUILD_JWKS
    delete process.env.SUPABASE_BUILD_JWKS_FETCHED
  })

  function loadBuildConfig() {
    return loadConfig(
      'production',
      { NEXT_PUBLIC_SUPABASE_URL: 'https://proj.supabase.co' },
      'phase-production-build',
    )
  }

  it('inlines the fetched JWKS during the production build phase', async () => {
    fetchBuildJwksSpy.mockResolvedValue(JWKS)
    const config = await loadBuildConfig()
    expect(config.env?.SUPABASE_BUILD_JWKS).toBe(JWKS)
    expect(fetchBuildJwksSpy).toHaveBeenCalledWith('https://proj.supabase.co')
  })

  it('fetches the JWKS once per build across repeated config loads', async () => {
    fetchBuildJwksSpy.mockResolvedValue(JWKS)
    await loadBuildConfig()
    const second = await loadBuildConfig()
    expect(second.env?.SUPABASE_BUILD_JWKS).toBe(JWKS)
    expect(fetchBuildJwksSpy).toHaveBeenCalledTimes(1)
  })

  it('does not retry the fetch on later config loads after it failed', async () => {
    fetchBuildJwksSpy.mockResolvedValue('')
    await loadBuildConfig()
    const second = await loadBuildConfig()
    expect(second.env?.SUPABASE_BUILD_JWKS).toBe('')
    expect(fetchBuildJwksSpy).toHaveBeenCalledTimes(1)
  })

  it('replaces a JWKS already in the environment with the fetched one', async () => {
    process.env.SUPABASE_BUILD_JWKS = '{"keys":[{"kid":"stale","kty":"EC"}]}'
    fetchBuildJwksSpy.mockResolvedValue(JWKS)
    const config = await loadBuildConfig()
    expect(config.env?.SUPABASE_BUILD_JWKS).toBe(JWKS)
    expect(fetchBuildJwksSpy).toHaveBeenCalledTimes(1)
  })

  it('fetches when the fetched marker is set without a JWKS', async () => {
    process.env.SUPABASE_BUILD_JWKS_FETCHED = '1'
    fetchBuildJwksSpy.mockResolvedValue(JWKS)
    const config = await loadBuildConfig()
    expect(config.env?.SUPABASE_BUILD_JWKS).toBe(JWKS)
    expect(fetchBuildJwksSpy).toHaveBeenCalledTimes(1)
  })

  it('leaves the JWKS empty and skips the fetch outside the build phase', async () => {
    const config = await loadConfig('development', {}, 'phase-development-server')
    expect(config.env?.SUPABASE_BUILD_JWKS).toBe('')
    expect(fetchBuildJwksSpy).not.toHaveBeenCalled()
  })
})

describe('next.config — CSP local Supabase hostname match', () => {
  beforeEach(() => {
    vi.resetModules()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  const directive = (csp: string, name: string) =>
    csp.split(';').find((d) => d.trim().startsWith(`${name} `)) ?? ''

  it.each([
    'http://localhost.example.com',
    'http://localhost.attacker.test:54321',
    'http://localhost@evil.com',
    'http://localhost-x.com',
    'https://localhost:54321',
    'http://[::1]:54321',
  ])('omits localhost from img-src and connect-src for %s', async (url) => {
    const csp = await getCspForEnv('production', { NEXT_PUBLIC_SUPABASE_URL: url })
    for (const name of ['img-src', 'connect-src']) {
      const d = directive(csp, name)
      expect(d.trim(), name).toMatch(new RegExp(`^${name} \\S`))
      expect(d, name).not.toContain('localhost')
      expect(d, name).not.toContain('127.0.0.1')
    }
  })

  it.each(['http://127.0.0.1:54321', 'http://localhost:54321'])(
    'allows http localhost and 127.0.0.1 in img-src and connect-src for %s',
    async (url) => {
      const csp = await getCspForEnv('production', { NEXT_PUBLIC_SUPABASE_URL: url })
      for (const name of ['img-src', 'connect-src']) {
        const d = directive(csp, name)
        expect(d, name).toContain('http://localhost:*')
        expect(d, name).toContain('http://127.0.0.1:*')
      }
    },
  )
})

describe('next.config — docs file tracing', () => {
  it('includes the docs content files in the bundle of both docs routes', async () => {
    const config = await loadConfig('production')
    expect(config.outputFileTracingIncludes).toEqual({
      '/app/docs': ['./content/docs/**/*'],
      '/app/docs/*': ['./content/docs/**/*'],
    })
  })
})
