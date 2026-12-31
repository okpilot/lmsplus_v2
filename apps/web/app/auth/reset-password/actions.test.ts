import { format } from 'node:util'
import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ------------------------------------------------------------------

const {
  mockGetUser,
  mockGetClaims,
  mockUpdateUser,
  mockSignIn,
  mockSignOut,
  mockClearMarker,
  mockRecordAuthEvent,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockGetClaims: vi.fn(),
  mockUpdateUser: vi.fn(),
  mockSignIn: vi.fn(),
  mockSignOut: vi.fn(),
  mockClearMarker: vi.fn(),
  mockRecordAuthEvent: vi.fn(),
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }),
}))

vi.mock('next/navigation', () => ({
  // The real redirect() throws, so nothing after it runs.
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`)
  },
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: mockGetUser,
      getClaims: mockGetClaims,
      updateUser: mockUpdateUser,
      signInWithPassword: mockSignIn,
      signOut: mockSignOut,
    },
  }),
}))

vi.mock('@/lib/audit/record-auth-event', () => ({
  recordAuthEvent: (...args: unknown[]) => mockRecordAuthEvent(...args),
}))

vi.mock('@/lib/auth/password-pending-marker', () => ({
  clearPasswordPendingMarker: (...args: unknown[]) => mockClearMarker(...args),
}))

// ---- Subject under test -------------------------------------------------------

import { resetOwnPassword } from './actions'

// ---- Helpers ------------------------------------------------------------------

const USER_ID = 'aaaaaaaa-0000-4000-a000-000000000002'
const EMAIL = 'student@example.com'
const validInput = { password: 'newpassword123', confirmPassword: 'newpassword123' }

const CHANGED = 'redirect:/auth/reset-password/changed'

function mockSignInMethod(method: 'otp' | 'password', ageSeconds = 0) {
  mockGetClaims.mockResolvedValue({
    data: {
      claims: {
        sub: USER_ID,
        role: 'authenticated',
        amr: [{ method, timestamp: Math.floor(Date.now() / 1000) - ageSeconds }],
      },
    },
    error: null,
  })
}

function mockAuthenticatedUser() {
  mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: EMAIL } }, error: null })
}

beforeEach(() => {
  vi.resetAllMocks()
  mockSignOut.mockResolvedValue({})
  mockSignIn.mockResolvedValue({ error: null })
  mockRecordAuthEvent.mockResolvedValue(undefined)
  mockClearMarker.mockResolvedValue(undefined)
  mockSignInMethod('otp')
})

describe('resetOwnPassword', () => {
  describe('input validation', () => {
    it('returns a non-session failure when password is too short', async () => {
      const result = await resetOwnPassword({ password: 'ab', confirmPassword: 'ab' })

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.isSessionMissing).toBe(false)
      expect(result.message).toBe('Password must be at least 6 characters')
      expect(mockGetUser).not.toHaveBeenCalled()
    })

    it('returns a non-session failure when passwords do not match', async () => {
      const result = await resetOwnPassword({ password: 'password123', confirmPassword: 'nope' })

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.isSessionMissing).toBe(false)
      expect(result.message).toBe('Passwords do not match')
    })
  })

  describe('missing session', () => {
    it('returns isSessionMissing true with the expired-link message when there is no user', async () => {
      mockGetUser.mockResolvedValue({ data: { user: null }, error: null })

      const result = await resetOwnPassword(validInput)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.isSessionMissing).toBe(true)
      expect(result.message).toBe('Your reset session has expired. Please request a new code.')
      expect(mockUpdateUser).not.toHaveBeenCalled()
    })

    it('returns isSessionMissing true when getUser errors', async () => {
      mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'JWT expired' } })

      const result = await resetOwnPassword(validInput)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.isSessionMissing).toBe(true)
    })
  })

  describe('sign-in that is not a recent recovery sign-in', () => {
    it('signs this device out and sends a code used more than 10 minutes ago to the sign-in page', async () => {
      mockAuthenticatedUser()
      mockSignInMethod('otp', 601)
      mockUpdateUser.mockResolvedValue({ error: null })

      await expect(resetOwnPassword(validInput)).rejects.toThrow('redirect:/?error=reset_expired')

      expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
      expect(mockUpdateUser).not.toHaveBeenCalled()
      expect(mockClearMarker).not.toHaveBeenCalled()
    })

    it.each([
      ['alone', [['password', 0]]],
      [
        'older than a code',
        [
          ['otp', 0],
          ['password', 601],
        ],
      ],
      [
        'newer than a code',
        [
          ['password', 0],
          ['otp', 601],
        ],
      ],
    ] as const)(
      'sends a password sign-in %s back to the reset page, with no sign-out and no password change',
      async (_, methods) => {
        const now = Math.floor(Date.now() / 1000)
        const amr = methods.map(([method, age]) => ({ method, timestamp: now - age }))
        mockAuthenticatedUser()
        mockGetClaims.mockResolvedValue({ data: { claims: { sub: USER_ID, amr } }, error: null })
        mockUpdateUser.mockResolvedValue({ error: null })

        await expect(resetOwnPassword(validInput)).rejects.toThrow(
          /^redirect:\/auth\/reset-password$/,
        )

        expect(mockSignOut).not.toHaveBeenCalled()
        expect(mockUpdateUser).not.toHaveBeenCalled()
        expect(mockClearMarker).not.toHaveBeenCalled()
      },
    )

    it.each([
      [
        'its code',
        new AuthApiError('private detail', 500, 'unexpected_failure'),
        'unexpected_failure',
      ],
      ['its name', new AuthRetryableFetchError('private detail', 503), 'AuthRetryableFetchError'],
    ])('still refuses when the sign-out fails, and logs only %s', async (_, error, logged) => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockAuthenticatedUser()
      mockSignInMethod('otp', 601)
      mockSignOut.mockResolvedValue({ error })

      await expect(resetOwnPassword(validInput)).rejects.toThrow('redirect:/?error=reset_expired')

      expect(consoleSpy).toHaveBeenCalledTimes(1)
      const line = format(...(consoleSpy.mock.calls[0] ?? []))
      expect(line).toContain(logged)
      expect(line).not.toContain('private detail')
      consoleSpy.mockRestore()
    })
  })

  describe('sign-in that cannot be read', () => {
    it('asks the person to try again and leaves the password unchanged', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mockAuthenticatedUser()
      mockGetClaims.mockResolvedValue({
        data: null,
        error: new AuthRetryableFetchError('unreachable', 503),
      })
      mockUpdateUser.mockResolvedValue({ error: null })

      const result = await resetOwnPassword(validInput)

      expect(result).toEqual({
        ok: false,
        isSessionMissing: false,
        message: 'Unable to update password. Please try again.',
      })
      expect(mockUpdateUser).not.toHaveBeenCalled()
      expect(mockSignOut).not.toHaveBeenCalled()
    })
  })

  describe('updateUser failure', () => {
    it('maps a "session missing" auth error to isSessionMissing true', async () => {
      mockAuthenticatedUser()
      mockUpdateUser.mockResolvedValue({ error: new AuthSessionMissingError() })

      const result = await resetOwnPassword(validInput)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.isSessionMissing).toBe(true)
      expect(result.message).toBe('Your reset session has expired. Please request a new code.')
      expect(mockClearMarker).not.toHaveBeenCalled()
    })

    it.each(['session_not_found', 'session_expired'])(
      'maps an AuthApiError with code %s to isSessionMissing true',
      async (code) => {
        mockAuthenticatedUser()
        mockUpdateUser.mockResolvedValue({ error: new AuthApiError('gone', 403, code) })

        const result = await resetOwnPassword(validInput)

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.isSessionMissing).toBe(true)
      },
    )

    it('does not classify another code whose message contains "session" as session-missing', async () => {
      mockAuthenticatedUser()
      mockUpdateUser.mockResolvedValue({
        error: new AuthApiError('weak session password', 422, 'weak_password'),
      })

      const result = await resetOwnPassword(validInput)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.isSessionMissing).toBe(false)
    })

    it('returns a generic failure for other auth errors', async () => {
      mockAuthenticatedUser()
      mockUpdateUser.mockResolvedValue({ error: { message: 'password too weak' } })

      const result = await resetOwnPassword(validInput)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.isSessionMissing).toBe(false)
      expect(result.message).toBe('Unable to update password. Please try again.')
      expect(mockSignIn).not.toHaveBeenCalled()
    })
  })

  describe('happy path', () => {
    it('saves the password, signs in with it before the records, then signs out everywhere', async () => {
      const order: string[] = []
      mockAuthenticatedUser()
      mockUpdateUser.mockImplementation(async () => {
        order.push('update')
        return { error: null }
      })
      mockSignIn.mockImplementation(async () => {
        order.push('sign in')
        return { error: null }
      })
      mockRecordAuthEvent.mockImplementation(async () => {
        order.push('record')
      })
      mockClearMarker.mockImplementation(async () => {
        order.push('record')
      })
      mockSignOut.mockImplementation(async () => {
        order.push('sign out')
        return {}
      })

      await expect(resetOwnPassword(validInput)).rejects.toThrow(CHANGED)

      expect(order).toEqual(['update', 'sign in', 'record', 'record', 'sign out'])
      expect(mockSignIn).toHaveBeenCalledWith({ email: EMAIL, password: 'newpassword123' })
    })

    it.each([
      ['is refused', async () => ({ error: { message: 'rate limit', code: 'over_request' } })],
      ['throws', async () => Promise.reject(new Error('network down'))],
    ])(
      'still records the change and signs out everywhere when the new sign-in %s',
      async (_, signIn) => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        mockAuthenticatedUser()
        mockUpdateUser.mockResolvedValue({ error: null })
        mockSignIn.mockImplementation(signIn)

        await expect(resetOwnPassword(validInput)).rejects.toThrow(CHANGED)

        expect(mockSignIn).toHaveBeenCalledTimes(1)
        expect(mockRecordAuthEvent).toHaveBeenCalledTimes(1)
        expect(mockClearMarker).toHaveBeenCalledWith(USER_ID)
        expect(mockSignOut).toHaveBeenCalledTimes(1)
        expect(consoleSpy).toHaveBeenCalled()
        consoleSpy.mockRestore()
      },
    )

    it('clears the pending-password marker, signs out and opens the confirmation page', async () => {
      mockAuthenticatedUser()
      mockUpdateUser.mockResolvedValue({ error: null })

      await expect(resetOwnPassword(validInput)).rejects.toThrow(CHANGED)

      expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'newpassword123' })
      expect(mockClearMarker).toHaveBeenCalledWith(USER_ID)
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    it('records a self user.password_changed audit event on success', async () => {
      mockAuthenticatedUser()
      mockUpdateUser.mockResolvedValue({ error: null })

      await expect(resetOwnPassword(validInput)).rejects.toThrow(CHANGED)

      expect(mockRecordAuthEvent).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ eventType: 'user.password_changed', resourceId: USER_ID }),
      )
    })

    it('still succeeds when the marker clear is a silent no-op', async () => {
      mockAuthenticatedUser()
      mockUpdateUser.mockResolvedValue({ error: null })

      await expect(resetOwnPassword(validInput)).rejects.toThrow(CHANGED)

      expect(mockSignOut).toHaveBeenCalled()
    })

    it.each([
      [
        'a code, then a name',
        new AuthApiError('private detail', 500, 'unexpected_failure'),
        new AuthRetryableFetchError('private detail', 503),
        'unexpected_failure',
        'AuthRetryableFetchError',
      ],
      [
        'a name, then a code',
        new AuthRetryableFetchError('private detail', 503),
        new AuthApiError('private detail', 500, 'unexpected_failure'),
        'AuthRetryableFetchError',
        'unexpected_failure',
      ],
    ])(
      'still succeeds and signs this device out when the sign-out everywhere fails, logging %s',
      async (_, first, second, firstLogged, secondLogged) => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        mockAuthenticatedUser()
        mockUpdateUser.mockResolvedValue({ error: null })
        mockSignOut.mockResolvedValueOnce({ error: first }).mockResolvedValueOnce({ error: second })

        await expect(resetOwnPassword(validInput)).rejects.toThrow(CHANGED)

        expect(mockSignOut).toHaveBeenCalledTimes(2)
        expect(mockSignOut).toHaveBeenLastCalledWith({ scope: 'local' })
        expect(consoleSpy).toHaveBeenCalledTimes(2)
        const [firstLine, secondLine] = consoleSpy.mock.calls.map((call) => format(...call))
        expect(firstLine).toContain(firstLogged)
        expect(secondLine).toContain(secondLogged)
        expect(`${firstLine}\n${secondLine}`).not.toContain('private detail')
        consoleSpy.mockRestore()
      },
    )
  })
})
