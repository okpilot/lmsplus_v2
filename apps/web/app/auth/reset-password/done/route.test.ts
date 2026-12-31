import { format } from 'node:util'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const { cookieJar, mockDelete, mockGetClaims, mockSignOut } = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
  mockDelete: vi.fn(),
  mockGetClaims: vi.fn(),
  mockSignOut: vi.fn(),
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name)
      return value === undefined ? undefined : { name, value }
    },
    delete: mockDelete,
  }),
}))

vi.mock('next/navigation', () => ({
  // The real redirect() throws, so nothing after it runs.
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`)
  },
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getClaims: mockGetClaims, signOut: mockSignOut },
  }),
}))

const COOKIE = '__recovery_pending'

function mockSignInMethod(method: string, ageSeconds = 0) {
  const timestamp = Math.floor(Date.now() / 1000) - ageSeconds
  mockGetClaims.mockResolvedValue({
    data: { claims: { sub: 'u1', role: 'authenticated', amr: [{ method, timestamp }] } },
    error: null,
  })
}

/** Runs the route and returns the address it sends the browser to. */
async function destination() {
  const outcome = await GET().then(
    () => 'no redirect',
    (error: Error) => error.message,
  )
  return outcome.replace('redirect:', '')
}

beforeEach(() => {
  vi.resetAllMocks()
  cookieJar.clear()
  mockDelete.mockImplementation((name: string) => cookieJar.delete(name))
  mockSignOut.mockResolvedValue({ error: null })
})

describe('GET /auth/reset-password/done', () => {
  describe('with a pending reset', () => {
    beforeEach(() => {
      cookieJar.set(COOKIE, '1')
    })

    it('lets a password sign-in into the app and ends the pending reset', async () => {
      mockSignInMethod('password')

      expect(await destination()).toBe('/auth/login-complete')

      expect(mockSignOut).not.toHaveBeenCalled()
      expect(cookieJar.has(COOKIE)).toBe(false)
    })

    it.each([
      ['a reset code used just now', 'otp', 0],
      ['a reset code used more than 10 minutes ago', 'otp', 601],
      ['another sign-in method', 'magiclink', 0],
    ])('signs this device out after %s', async (_, method, age) => {
      mockSignInMethod(method, age)

      expect(await destination()).toBe('/?error=reset_expired')

      expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
      expect(cookieJar.has(COOKIE)).toBe(false)
    })

    it.each([
      ['nobody is signed in', null],
      ['the sign-in cannot be read', new AuthRetryableFetchError('unreachable', 503)],
    ])('opens the sign-in page without an error message when %s', async (_, error) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mockGetClaims.mockResolvedValue({ data: null, error })

      expect(await destination()).toBe('/')

      expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
      expect(cookieJar.has(COOKIE)).toBe(false)
    })

    it.each([
      [
        'its code',
        new AuthApiError('private detail', 500, 'unexpected_failure'),
        'unexpected_failure',
      ],
      ['its name', new AuthRetryableFetchError('private detail', 503), 'AuthRetryableFetchError'],
    ])('still refuses when the sign-out fails, and logs only %s', async (_, error, logged) => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockSignInMethod('otp')
      mockSignOut.mockResolvedValue({ error })

      expect(await destination()).toBe('/?error=reset_expired')

      expect(cookieJar.has(COOKIE)).toBe(false)
      expect(consoleSpy).toHaveBeenCalledTimes(1)
      const line = format(...(consoleSpy.mock.calls[0] ?? []))
      expect(line).toContain(logged)
      expect(line).not.toContain('private detail')
      consoleSpy.mockRestore()
    })

    it('does not go on when the pending reset cannot be ended', async () => {
      mockSignInMethod('password')
      mockDelete.mockImplementation(() => {
        throw new Error('cookie store unavailable')
      })

      expect(await destination()).toBe('cookie store unavailable')
    })
  })

  // A link from another site must not end a sign-in.
  it('keeps the sign-in when no reset is pending', async () => {
    mockSignInMethod('otp')

    expect(await destination()).toBe('/auth/login-complete')

    expect(mockSignOut).not.toHaveBeenCalled()
  })
})
