import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const { mockGetUser, mockRpcHelper, mockCheckConsent, mockFrom, mockSignOut } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockRpcHelper: vi.fn(),
  mockCheckConsent: vi.fn(),
  mockFrom: vi.fn(),
  mockSignOut: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: mockGetUser,
      signOut: mockSignOut,
    },
    from: mockFrom,
    rpc: mockRpcHelper,
  }),
}))

vi.mock('@/lib/consent/check-consent', () => ({
  checkConsentStatus: mockCheckConsent,
}))

vi.mock('@/lib/consent/consent-cookie', () => ({
  setConsentCookie: (
    store: { set: (name: string, value: string, opts: Record<string, unknown>) => void },
    userId: string,
    // Mirrors the real cookie name (`CONSENT_COOKIE` in versions.ts) as a literal —
    // vi.mock factories can't reference an outer-scope import.
  ) => store.set('__consent_u', `v1.0:v1.0:${userId}`, { httpOnly: true, maxAge: 31_536_000 }),
}))

function makeRequest(url: string) {
  return new NextRequest(url)
}

describe('GET /auth/login-complete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['there is no session', new AuthSessionMissingError()],
    ['the session has ended', new AuthApiError('Session expired', 403, 'session_expired')],
  ])('redirects to login without a log line when %s', async (_case, error) => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetUser.mockResolvedValue({ data: { user: null }, error })

    const response = await GET(
      makeRequest('http://localhost:3000/auth/login-complete?next=%2Fapp%2Fquiz'),
    )

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/')
    expect(location.search).toBe('')
    expect(mockRpcHelper).not.toHaveBeenCalled()
    expect(consoleSpy).not.toHaveBeenCalled()
    consoleSpy.mockRestore()
  })

  it.each([
    [
      'keeps a safe next page',
      '?next=%2Fapp%2Finternal-exam',
      { error: 'profile_lookup_failed', next: '/app/internal-exam' },
    ],
    ['drops an unsafe next page', '?next=%2F%2Fevil.com', { error: 'profile_lookup_failed' }],
  ])(
    'returns to login with the could-not-verify message, logs and %s when the sign-in service fails',
    async (_case, query, expected) => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockGetUser.mockResolvedValue({
        data: { user: null },
        error: new AuthRetryableFetchError('fetch failed', 0),
      })

      const response = await GET(makeRequest(`http://localhost:3000/auth/login-complete${query}`))

      expect(response.status).toBe(307)
      const location = new URL(response.headers.get('location') ?? '')
      expect(location.pathname).toBe('/')
      expect(Object.fromEntries(location.searchParams)).toEqual(expected)
      expect(mockRpcHelper).not.toHaveBeenCalled()
      expect(mockSignOut).not.toHaveBeenCalled()
      expect(consoleSpy.mock.calls).toEqual([['[login-complete] getUser failed:', 'fetch failed']])
      consoleSpy.mockRestore()
    },
  )

  it('redirects to /app/dashboard when consent is satisfied', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: null })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(makeRequest('http://localhost:3000/auth/login-complete'))

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/app/dashboard')
    expect(mockRpcHelper).toHaveBeenCalledWith('record_login')
  })

  it('sets consent cookie when consent is satisfied', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: null })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(makeRequest('http://localhost:3000/auth/login-complete'))

    const setCookie = response.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('__consent_u=v1.0%3Av1.0%3Auser-1')
  })

  it('sets consent cookie with a 1-year max-age when consent is satisfied', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: null })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(makeRequest('http://localhost:3000/auth/login-complete'))

    const setCookie = response.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('Max-Age=31536000')
  })

  it('redirects to /consent when consent is required', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: null })
    mockCheckConsent.mockResolvedValue('required')

    const response = await GET(makeRequest('http://localhost:3000/auth/login-complete'))

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/consent')
  })

  it('redirects to the validated next path when consent is satisfied', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: null })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(
      makeRequest('http://localhost:3000/auth/login-complete?next=%2Fapp%2Finternal-exam'),
    )

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/app/internal-exam')
  })

  it('falls back to /app/dashboard when the next path is an open redirect', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: null })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(
      makeRequest('http://localhost:3000/auth/login-complete?next=%2F%2Fevil.com'),
    )

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/app/dashboard')
  })

  it('carries the validated next path through to /consent when consent is required', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: null })
    mockCheckConsent.mockResolvedValue('required')

    const response = await GET(
      makeRequest('http://localhost:3000/auth/login-complete?next=%2Fapp%2Finternal-exam'),
    )

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/consent')
    expect(location.searchParams.get('next')).toBe('/app/internal-exam')
  })

  it('redirects to /consent even if record_login fails and consent is required', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: { message: 'DB connection lost' } })
    mockCheckConsent.mockResolvedValue('required')

    const response = await GET(makeRequest('http://localhost:3000/auth/login-complete'))

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/consent')
    expect(consoleSpy).toHaveBeenCalledWith(
      '[login-complete] record_login RPC failed:',
      'DB connection lost',
    )
    consoleSpy.mockRestore()
  })

  it('reads no users row and does not sign out on a plain login', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockRpcHelper.mockResolvedValue({ data: null, error: null })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(makeRequest('http://localhost:3000/auth/login-complete'))

    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/app/dashboard')
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockSignOut).not.toHaveBeenCalled()
  })
})
