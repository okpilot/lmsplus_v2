import { format } from 'node:util'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { signInWithNewPassword } from './sign-in-with-new-password'

const mockSignIn = vi.fn()
const supabase = {
  auth: { signInWithPassword: mockSignIn },
} as unknown as Parameters<typeof signInWithNewPassword>[0]

const EMAIL = 'student@example.com'
const PASSWORD = 'newpassword123'

function run(email: string | undefined = EMAIL) {
  const input = { email, password: PASSWORD, context: 'someFlow' }
  return signInWithNewPassword(supabase, input as Parameters<typeof signInWithNewPassword>[1])
}

beforeEach(() => {
  vi.resetAllMocks()
  mockSignIn.mockResolvedValue({ error: null })
})

describe('signInWithNewPassword', () => {
  it('signs in with the email and the new password', async () => {
    await expect(run()).resolves.toBe(true)

    expect(mockSignIn).toHaveBeenCalledWith({ email: EMAIL, password: PASSWORD })
  })

  it.each([
    [
      'is refused',
      async () => ({ error: { message: 'rate limit', code: 'over_request_rate_limit' } }),
      'over_request_rate_limit',
    ],
    ['throws', async () => Promise.reject(new Error('network down')), 'network down'],
  ])(
    'reports failure and logs under the caller, without the password, when the sign-in %s',
    async (_, signIn, reason) => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockSignIn.mockImplementation(signIn)

      await expect(run()).resolves.toBe(false)

      const logged = consoleSpy.mock.calls.map((call) => format(...call)).join('\n')
      expect(logged).toContain('[someFlow]')
      expect(logged).toContain(reason)
      expect(logged).not.toContain(PASSWORD)
      consoleSpy.mockRestore()
    },
  )

  it('reports failure without a sign-in attempt when there is no email', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const input = { email: undefined, password: PASSWORD, context: 'someFlow' }
    const result = await signInWithNewPassword(
      supabase,
      input as unknown as Parameters<typeof signInWithNewPassword>[1],
    )

    expect(result).toBe(false)
    expect(mockSignIn).not.toHaveBeenCalled()
    expect(consoleSpy.mock.calls.map((call) => format(...call)).join('\n')).toContain('[someFlow]')
    consoleSpy.mockRestore()
  })
})
