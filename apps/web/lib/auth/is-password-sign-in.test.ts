import { describe, expect, it } from 'vitest'
import { isPasswordSignIn } from './is-password-sign-in'

const NOW = new Date('2026-06-15T12:00:00Z')
const NOW_SECONDS = NOW.getTime() / 1000

const entry = (method: string, secondsAgo = 0) => ({ method, timestamp: NOW_SECONDS - secondsAgo })

type Claims = Parameters<typeof isPasswordSignIn>[0]

const claimsWith = (amr: unknown) =>
  ({ sub: 'u1', role: 'authenticated', amr }) as unknown as Claims

describe('isPasswordSignIn', () => {
  it.each([
    ['a password sign-in', [entry('password')]],
    ['a password with a second method', [entry('totp'), entry('password')]],
  ])('accepts %s', (_label, amr) => {
    expect(isPasswordSignIn(claimsWith(amr))).toBe(true)
  })

  it.each([
    ['a mailed code alone', [entry('otp')]],
    ['method names without entries', ['password']],
    ['an empty list of methods', []],
    ['a method that is not in a list', entry('password')],
    ['no list of methods', undefined],
  ])('refuses %s', (_label, amr) => {
    expect(isPasswordSignIn(claimsWith(amr))).toBe(false)
  })

  it('refuses when there are no readable claims', () => {
    expect(isPasswordSignIn(null)).toBe(false)
  })
})
