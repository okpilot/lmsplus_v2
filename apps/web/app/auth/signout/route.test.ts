import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const { mockGetClaims, mockSignOut, mockFrom, mockCookieSet } = vi.hoisted(() => ({
  mockGetClaims: vi.fn(),
  mockSignOut: vi.fn(),
  mockFrom: vi.fn(),
  mockCookieSet: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getClaims: mockGetClaims, signOut: mockSignOut },
    from: mockFrom,
  }),
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({ set: mockCookieSet, getAll: () => [] }),
}))

function profileResult(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  chain.select = self
  chain.eq = self
  chain.is = self
  chain.maybeSingle = async () => result
  chain.single = async () => result
  mockFrom.mockReturnValue(chain)
}

function req() {
  return new NextRequest('http://localhost:3000/auth/signout')
}

function claimsFor(method: 'otp' | 'password', ageSeconds = 0) {
  const amr = [{ method, timestamp: Math.floor(Date.now() / 1000) - ageSeconds }]
  return { data: { claims: { sub: 'u1', role: 'authenticated', amr } }, error: null }
}

beforeEach(() => {
  vi.resetAllMocks()
  mockGetClaims.mockResolvedValue(claimsFor('password'))
  mockSignOut.mockResolvedValue({ error: null })
})

describe('GET /auth/signout', () => {
  it('redirects an active caller to /app/dashboard without signing out', async () => {
    profileResult({ data: { id: 'u1' }, error: null })

    const res = await GET(req())

    expect(mockSignOut).not.toHaveBeenCalled()
    expect(new URL(res.headers.get('location') ?? '').pathname).toBe('/app/dashboard')
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('redirects to /?error=profile_lookup_failed without signing out when the profile read errors', async () => {
    profileResult({ data: null, error: { message: 'db down' } })

    const res = await GET(req())

    expect(mockSignOut).not.toHaveBeenCalled()
    const loc = new URL(res.headers.get('location') ?? '')
    expect(loc.pathname).toBe('/')
    expect(loc.searchParams.get('error')).toBe('profile_lookup_failed')
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('signs out locally and shows the start page without an error when the sign-in has ended', async () => {
    profileResult({
      data: null,
      error: { code: 'sign_in_ended', message: 'not_authenticated' },
    })

    const res = await GET(req())

    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
    const loc = new URL(res.headers.get('location') ?? '')
    expect(loc.pathname).toBe('/')
    expect(loc.searchParams.get('error')).toBeNull()
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('redirects to / without signing out when there is no session', async () => {
    mockGetClaims.mockResolvedValue({ data: null, error: { message: 'no session' } })
    profileResult({ data: null, error: null })

    const res = await GET(req())

    expect(mockSignOut).not.toHaveBeenCalled()
    expect(new URL(res.headers.get('location') ?? '').pathname).toBe('/')
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('signs out this device and says the reset has expired for an old sign-in by code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetClaims.mockResolvedValue(claimsFor('otp', 601))

    const res = await GET(req())

    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
    const loc = new URL(res.headers.get('location') ?? '')
    expect(loc.pathname).toBe('/')
    expect(loc.searchParams.get('error')).toBe('reset_expired')
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('keeps a recent sign-in by code and shows the start page without an error', async () => {
    mockGetClaims.mockResolvedValue(claimsFor('otp'))

    const res = await GET(req())

    expect(mockSignOut).not.toHaveBeenCalled()
    const loc = new URL(res.headers.get('location') ?? '')
    expect(loc.pathname).toBe('/')
    expect(loc.searchParams.get('error')).toBeNull()
  })

  it('logs a failed sign-out of an old sign-in by code and still sends the person away', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetClaims.mockResolvedValue(claimsFor('otp', 601))
    mockSignOut.mockResolvedValue({ error: { message: 'unreachable' } })

    const res = await GET(req())

    expect(log).toHaveBeenCalledWith('[auth/signout] signOut failed:', 'unreachable')
    const loc = new URL(res.headers.get('location') ?? '')
    expect(loc.searchParams.get('error')).toBe('reset_expired')
  })

  it('keeps a password sign-in that could not be read the first time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetClaims.mockResolvedValueOnce({
      data: null,
      error: new AuthRetryableFetchError('unreachable', 503),
    })

    const res = await GET(req())

    expect(mockSignOut).not.toHaveBeenCalled()
    const loc = new URL(res.headers.get('location') ?? '')
    expect(loc.pathname).toBe('/')
    expect(loc.searchParams.get('error')).toBeNull()
  })
})
