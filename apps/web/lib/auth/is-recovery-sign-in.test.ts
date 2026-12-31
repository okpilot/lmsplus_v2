import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isPasswordSignIn, isRecoverySignIn } from './is-recovery-sign-in'

const NOW = new Date('2026-06-15T12:00:00Z')
const NOW_SECONDS = NOW.getTime() / 1000

const entry = (method: string, secondsAgo = 0) => ({ method, timestamp: NOW_SECONDS - secondsAgo })

type Claims = Parameters<typeof isRecoverySignIn>[0]

const claimsWith = (amr: unknown) =>
  ({ sub: 'u1', role: 'authenticated', amr }) as unknown as Claims

describe('isRecoverySignIn', () => {
  beforeEach(() => {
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
  ])('accepts %s', (_label, amr) => {
    expect(isRecoverySignIn(claimsWith(amr))).toBe(true)
  })

  it.each([
    ['a password sign-in', [entry('password')]],
    ['another sign-in method', [entry('magiclink')]],
    ['a code together with a password', [entry('otp'), entry('password')]],
    ['a code used more than 10 minutes ago', [entry('otp', 601)]],
    ['a recent code next to an old one', [entry('otp'), entry('otp', 601)]],
    ['a code stamped more than 60 seconds ahead', [entry('otp', -61)]],
    ['a code without a time', [{ method: 'otp' }]],
    ['method names without entries', ['otp']],
    ['an empty list of methods', []],
    ['a method that is not in a list', entry('otp')],
    ['no list of methods', undefined],
  ])('refuses %s', (_label, amr) => {
    expect(isRecoverySignIn(claimsWith(amr))).toBe(false)
  })

  it('refuses when there are no readable claims', () => {
    expect(isRecoverySignIn(null)).toBe(false)
  })
})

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
