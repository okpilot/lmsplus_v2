import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetClaims, mockGetUser } = vi.hoisted(() => ({
  mockGetClaims: vi.fn(),
  mockGetUser: vi.fn(),
}))

const buildJwks = vi.hoisted(() => ({
  value: undefined as { keys: { kid: string }[] } | undefined,
}))

vi.mock('./build-jwks', () => ({
  get BUILD_JWKS() {
    return buildJwks.value
  },
}))

import { verifySessionUser } from './verify-session-user'

// getUser stays on the client so a returning fallback fails the not-called assertions.
const client = {
  auth: { getClaims: mockGetClaims, getUser: mockGetUser },
}
const verify = () => verifySessionUser(client)

const USER_ID = '00000000-0000-4000-a000-000000000001'
const AMR = [{ method: 'password' }]

describe('verifySessionUser', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    buildJwks.value = undefined
  })

  it('returns the id and email from verified claims', async () => {
    mockGetClaims.mockResolvedValue({
      data: { claims: { sub: USER_ID, role: 'authenticated', amr: AMR, email: 'a@test.local' } },
      error: null,
    })
    await expect(verify()).resolves.toEqual({ id: USER_ID, email: 'a@test.local' })
    expect(mockGetUser).not.toHaveBeenCalled()
  })

  it('returns null email when the token carries none', async () => {
    mockGetClaims.mockResolvedValue({
      data: { claims: { sub: USER_ID, role: 'authenticated', amr: AMR } },
      error: null,
    })
    await expect(verify()).resolves.toEqual({ id: USER_ID, email: null })
  })

  it('returns null without a user lookup when claims verification yields no data', async () => {
    mockGetClaims.mockResolvedValue({ data: null, error: null })
    await expect(verify()).resolves.toBeNull()
    expect(mockGetUser).not.toHaveBeenCalled()
  })

  it.each([undefined, 'anon', 'service_role'])(
    'returns null when the token is not a signed-in user session (role %s)',
    async (role) => {
      mockGetClaims.mockResolvedValue({
        data: { claims: { sub: USER_ID, role, amr: AMR } },
        error: null,
      })
      await expect(verify()).resolves.toBeNull()
    },
  )

  it('returns null when the subject claim is missing', async () => {
    mockGetClaims.mockResolvedValue({
      data: { claims: { role: 'authenticated', amr: AMR, email: 'a@test.local' } },
      error: null,
    })
    await expect(verify()).resolves.toBeNull()
  })

  it('returns null when the subject claim is an empty string', async () => {
    mockGetClaims.mockResolvedValue({
      data: { claims: { sub: '', role: 'authenticated', amr: AMR } },
      error: null,
    })
    await expect(verify()).resolves.toBeNull()
    expect(mockGetUser).not.toHaveBeenCalled()
  })

  it.each([
    ['a mailed code', [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }]],
    ['another sign-in method', [{ method: 'magiclink' }]],
    ['a token that names no sign-in method', undefined],
  ])('does not count %s as signed in', async (_label, amr) => {
    mockGetClaims.mockResolvedValue({
      data: { claims: { sub: USER_ID, role: 'authenticated', amr } },
      error: null,
    })
    await expect(verify()).resolves.toBeNull()
    expect(mockGetUser).not.toHaveBeenCalled()
  })

  it('returns null for an anonymous session', async () => {
    mockGetClaims.mockResolvedValue({
      data: { claims: { sub: USER_ID, role: 'authenticated', amr: AMR, is_anonymous: true } },
      error: null,
    })
    await expect(verify()).resolves.toBeNull()
  })

  it('verifies the cookie session by calling getClaims with no arguments', async () => {
    mockGetClaims.mockResolvedValue({
      data: { claims: { sub: USER_ID, role: 'authenticated', amr: AMR } },
      error: null,
    })
    await verify()
    expect(mockGetClaims).toHaveBeenCalledTimes(1)
    expect(mockGetClaims.mock.calls[0]).toEqual([])
  })

  it('verifies against the build-time key set when one is inlined', async () => {
    const jwks = { keys: [{ kid: 'k1' }] }
    buildJwks.value = jwks
    mockGetClaims.mockResolvedValue({
      data: { claims: { sub: USER_ID, role: 'authenticated', amr: AMR } },
      error: null,
    })
    await verify()
    expect(mockGetClaims.mock.calls[0]).toEqual([undefined, { jwks }])
  })

  it('returns null without logging when there is no session', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockGetClaims.mockResolvedValue({ data: null, error: null })
    await expect(verify()).resolves.toBeNull()
    expect(spy).not.toHaveBeenCalled()
  })

  it.each([
    [new AuthApiError('text of the request\nsecond line', 403, 'bad_jwt'), 'bad_jwt', 403],
    [new AuthRetryableFetchError('fetch failed', 0), 'AuthRetryableFetchError', 0],
  ])(
    'returns null and logs the code or the name of the error, not its message (case %#)',
    async (error, logged, status) => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      mockGetClaims.mockResolvedValue({ data: null, error })
      await expect(verify()).resolves.toBeNull()
      expect(spy.mock.calls).toEqual([['[verifySessionUser] getClaims failed:', logged, status]])
      expect(mockGetUser).not.toHaveBeenCalled()
    },
  )

  it('returns null and logs without a user lookup when claims verification throws', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockGetClaims.mockRejectedValue(new Error('JWKS fetch failed'))
    await expect(verify()).resolves.toBeNull()
    expect(spy).toHaveBeenCalledWith('[verifySessionUser] getClaims failed:', 'JWKS fetch failed')
    expect(mockGetUser).not.toHaveBeenCalled()
  })
})
