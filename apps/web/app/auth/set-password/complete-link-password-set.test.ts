import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockCookieSet, mockRecordSet, mockUpdateUser, mockSignIn, mockSignOut } = vi.hoisted(
  () => ({
    mockCookieSet: vi.fn(),
    mockRecordSet: vi.fn(),
    mockUpdateUser: vi.fn(),
    mockSignIn: vi.fn(),
    mockSignOut: vi.fn(),
  }),
)

vi.mock('next/headers', () => ({
  cookies: async () => ({ set: mockCookieSet, delete: vi.fn() }),
}))

vi.mock('@/lib/auth/finish-self-password-change', () => ({
  recordOwnPasswordSet: (...args: unknown[]) => mockRecordSet(...args),
}))

import { completeLinkPasswordSet } from './complete-link-password-set'

const USER_ID = 'aaaaaaaa-0000-4000-a000-000000000003'
const EMAIL = 'student@example.com'
const CHANGED = { success: true, redirectTo: '/auth/reset-password/changed' }
const supabase = {
  auth: { updateUser: mockUpdateUser, signInWithPassword: mockSignIn, signOut: mockSignOut },
} as unknown as Parameters<typeof completeLinkPasswordSet>[0]

function run(email: string | undefined = EMAIL) {
  const input = { userId: USER_ID, password: 'newpassword123', email }
  return completeLinkPasswordSet(supabase, input)
}

beforeEach(() => {
  vi.resetAllMocks()
  mockUpdateUser.mockResolvedValue({ error: null })
  mockSignIn.mockResolvedValue({ error: null })
  mockSignOut.mockResolvedValue({ error: null })
})

describe('completeLinkPasswordSet', () => {
  it('saves and audits the password, signs in with it, ends other sessions and goes on', async () => {
    const order: string[] = []
    mockUpdateUser.mockImplementation(async () => {
      order.push('update')
      return { error: null }
    })
    mockRecordSet.mockImplementation(async () => {
      order.push('record')
    })
    mockSignIn.mockImplementation(async () => {
      order.push('sign in')
      return { error: null }
    })
    mockSignOut.mockImplementation(async () => {
      order.push('sign out')
      return { error: null }
    })

    const result = await run()

    expect(order).toEqual(['update', 'record', 'sign in', 'sign out'])
    expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'newpassword123' })
    expect(mockRecordSet).toHaveBeenCalledWith(supabase, {
      userId: USER_ID,
      context: 'setPasswordFromLink',
    })
    expect(mockSignIn).toHaveBeenCalledWith({ email: EMAIL, password: 'newpassword123' })
    expect(mockSignOut.mock.calls).toEqual([[{ scope: 'others' }]])
    expect(mockCookieSet).not.toHaveBeenCalled()
    expect(result).toEqual({ success: true, redirectTo: '/auth/login-complete' })
  })

  it.each([
    ['is refused', async () => ({ error: { message: 'rate limit', status: 429 } })],
    ['throws', async () => Promise.reject(new Error('network down'))],
  ])(
    'signs out all devices and reports the saved password when the new sign-in %s',
    async (_, signIn) => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockSignIn.mockImplementation(signIn)

      const result = await run()

      expect(result).toEqual(CHANGED)
      expect(mockSignOut.mock.calls).toEqual([[]])
      expect(mockRecordSet).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalled()
    },
  )

  it('signs out all devices and reports the saved password when there is no email', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await completeLinkPasswordSet(supabase, {
      userId: USER_ID,
      password: 'newpassword123',
      email: undefined,
    } as Parameters<typeof completeLinkPasswordSet>[1])

    expect(result).toEqual(CHANGED)
    expect(mockSignIn).not.toHaveBeenCalled()
    expect(mockSignOut.mock.calls).toEqual([[]])
    expect(spy).toHaveBeenCalled()
  })

  it('still succeeds when signing out other sessions fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockSignOut.mockResolvedValue({ error: { message: 'boom' } })

    const result = await run()

    expect(result).toEqual({ success: true, redirectTo: '/auth/login-complete' })
    expect(spy).toHaveBeenCalledWith('[setPasswordFromLink] sign-out others failed:', 'boom')
  })

  it.each([
    ['weak_password', 'That password is too weak. Choose a stronger one on the next screen.'],
    ['same_password', 'That is your current password. Choose a different one on the next screen.'],
    [
      'unexpected_failure',
      'We could not save that password. Choose a password on the next screen.',
    ],
  ])(
    'sends the student to reset-password with a tailored message when saving fails (%s)',
    async (code, message) => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockUpdateUser.mockResolvedValue({ error: { message: 'update failed', code } })

      const result = await run()

      expect(result).toEqual({
        success: false,
        error: message,
        redirectTo: '/auth/reset-password',
      })
      expect(mockSignIn).not.toHaveBeenCalled()
      expect(mockCookieSet).not.toHaveBeenCalled()
      expect(mockRecordSet).not.toHaveBeenCalled()
      expect(spy).toHaveBeenCalledWith('[setPasswordFromLink] Auth update error:', 'update failed')
    },
  )
})
