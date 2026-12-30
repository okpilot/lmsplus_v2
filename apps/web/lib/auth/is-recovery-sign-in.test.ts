import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetClaims } = vi.hoisted(() => ({ mockGetClaims: vi.fn() }))

vi.mock('./build-jwks', () => ({ BUILD_JWKS: undefined }))

import { isRecoverySignIn } from './is-recovery-sign-in'

const client = { auth: { getClaims: mockGetClaims } }

const NOW = new Date('2026-06-15T12:00:00Z')
const NOW_SECONDS = NOW.getTime() / 1000

const entry = (method: string, secondsAgo = 0) => ({ method, timestamp: NOW_SECONDS - secondsAgo })

function signedInWith(amr: unknown) {
  mockGetClaims.mockResolvedValue({
    data: { claims: { sub: 'u1', role: 'authenticated', amr } },
    error: null,
  })
}

describe('isRecoverySignIn', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['a mailed code used just now', [entry('otp')]],
    ['a code used exactly 10 minutes ago', [entry('otp', 600)]],
    ['a code stamped 60 seconds ahead of the server clock', [entry('otp', -60)]],
  ])('accepts %s', async (_label, amr) => {
    signedInWith(amr)
    await expect(isRecoverySignIn(client)).resolves.toBe(true)
  })

  it.each([
    ['a password sign-in', [entry('password')]],
    ['another sign-in method', [entry('magiclink')]],
    ['a code together with a password', [entry('otp'), entry('password')]],
    ['a code used more than 10 minutes ago', [entry('otp', 601)]],
    ['a code stamped more than 60 seconds ahead', [entry('otp', -61)]],
    ['a code without a time', [{ method: 'otp' }]],
    ['method names without entries', ['otp']],
    ['an empty list of methods', []],
    ['a method that is not in a list', entry('otp')],
    ['no list of methods', undefined],
  ])('refuses %s', async (_label, amr) => {
    signedInWith(amr)
    await expect(isRecoverySignIn(client)).resolves.toBe(false)
  })

  it('refuses when the sign-in cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetClaims.mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError('unreachable', 503),
    })
    await expect(isRecoverySignIn(client)).resolves.toBe(false)
  })

  it('refuses when reading the sign-in throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetClaims.mockRejectedValue(new Error('network'))
    await expect(isRecoverySignIn(client)).resolves.toBe(false)
  })
})
