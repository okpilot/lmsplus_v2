import { describe, expect, it, vi } from 'vitest'
import { checkConsentGate } from './consent-gate'

// Three releases: only the current pair and the one before it count.
// All versions differ, so that each half of a pair can be told from the others.
vi.mock('@/lib/consent/versions', () => ({
  CONSENT_VERSION_PAIRS: [
    { tos: 'tos-0', privacy: 'privacy-0' },
    { tos: 'tos-1', privacy: 'privacy-1' },
    { tos: 'tos-2', privacy: 'privacy-2' },
  ],
  CURRENT_TOS_VERSION: 'tos-2',
  CURRENT_PRIVACY_VERSION: 'privacy-2',
  CONSENT_COOKIE: '__consent_u',
}))

function passes(versions: string, pathname: string) {
  const redirectWithCookies = vi.fn(() => new Response(null))
  const result = checkConsentGate({
    userId: 'user-1',
    cookieValue: `${versions}:user-1`,
    nextPath: null,
    requestUrl: `http://localhost:3000${pathname}`,
    redirectWithCookies,
    pathname,
  })
  return result === null
}

describe('consent to a pair of versions', () => {
  it('counts only a whole pair on the running session', () => {
    expect(passes('tos-2:privacy-2', '/app/quiz/session')).toBe(true)
    expect(passes('tos-1:privacy-1', '/app/quiz/session')).toBe(true)

    expect(passes('tos-1:privacy-2', '/app/quiz/session')).toBe(false)
    expect(passes('tos-2:privacy-1', '/app/quiz/session')).toBe(false)
  })

  it('does not count the pair two releases back', () => {
    expect(passes('tos-1:privacy-1', '/app/quiz/session')).toBe(true)

    expect(passes('tos-0:privacy-0', '/app/quiz/session')).toBe(false)
  })
})
