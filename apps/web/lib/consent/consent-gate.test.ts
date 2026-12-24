import { describe, expect, it, vi } from 'vitest'
import { buildConsentCookieValue } from './check-consent'
import { checkConsentGate } from './consent-gate'

function makeRedirectWithCookies() {
  return vi.fn((url: URL) => new Response(null, { headers: { location: url.href } }))
}

function makeOpts(
  redirectWithCookies: ReturnType<typeof makeRedirectWithCookies>,
  overrides: Partial<Omit<Parameters<typeof checkConsentGate>[0], 'redirectWithCookies'>> = {},
) {
  return {
    userId: 'user-1',
    cookieValue: buildConsentCookieValue('user-1'),
    nextPath: null,
    pathname: '/app/dashboard',
    requestUrl: 'http://localhost:3000/app/dashboard',
    redirectWithCookies,
    ...overrides,
  }
}

describe('checkConsentGate', () => {
  it('falls through when the cookie matches the requesting user', () => {
    const result = checkConsentGate(makeOpts(makeRedirectWithCookies()))
    expect(result).toBeNull()
  })

  it('redirects to consent-refresh when no cookie is present', () => {
    const redirectWithCookies = makeRedirectWithCookies()

    checkConsentGate(makeOpts(redirectWithCookies, { cookieValue: undefined }))

    const [url] = redirectWithCookies.mock.calls[0] ?? []
    expect(url).toBeDefined()
    expect(url?.pathname).toBe('/auth/consent-refresh')
  })

  it('redirects to consent-refresh when the cookie belongs to a different user', () => {
    const redirectWithCookies = makeRedirectWithCookies()

    checkConsentGate(
      makeOpts(redirectWithCookies, {
        userId: 'user-1',
        cookieValue: buildConsentCookieValue('someone-else'),
      }),
    )

    const [url] = redirectWithCookies.mock.calls[0] ?? []
    expect(url?.pathname).toBe('/auth/consent-refresh')
  })

  it('carries the next path as a query param on the redirect', () => {
    const redirectWithCookies = makeRedirectWithCookies()

    checkConsentGate(
      makeOpts(redirectWithCookies, { cookieValue: undefined, nextPath: '/app/quiz' }),
    )

    const [url] = redirectWithCookies.mock.calls[0] ?? []
    expect(url?.searchParams.get('next')).toBe('/app/quiz')
  })

  it('omits the next query param when there is no next path', () => {
    const redirectWithCookies = makeRedirectWithCookies()

    checkConsentGate(makeOpts(redirectWithCookies, { cookieValue: undefined, nextPath: null }))

    const [url] = redirectWithCookies.mock.calls[0] ?? []
    expect(url?.searchParams.has('next')).toBe(false)
  })
})

describe('checkConsentGate with the consent to the version before', () => {
  // The pair before the current one: terms v1.0, privacy notice v1.0.
  const PREVIOUS = 'v1.0:v1.0:user-1'

  function run(pathname: string, cookieValue: string | undefined) {
    const redirectWithCookies = makeRedirectWithCookies()
    const result = checkConsentGate(
      makeOpts(redirectWithCookies, {
        cookieValue,
        pathname,
        requestUrl: `http://localhost:3000${pathname}`,
      }),
    )
    const targets = redirectWithCookies.mock.calls.map(([url]) => url.pathname)
    return { result, targets }
  }

  const SITTING_PATH = '/app/invigilation/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

  it.each([
    '/app/quiz/session',
    '/app/quiz/session/abc',
    '/app/exam-running',
    SITTING_PATH,
    `${SITTING_PATH}/report`,
  ])('lets a request pass on %s', (pathname) => {
    expect(run(pathname, PREVIOUS).result).toBeNull()
  })

  it.each(['/app/dashboard', '/app/quiz', '/app/settings'])(
    'redirects %s although the running session passes',
    (pathname) => {
      expect(run('/app/quiz/session/abc', PREVIOUS).result).toBeNull()

      expect(run(pathname, PREVIOUS).targets).toEqual(['/auth/consent-refresh'])
    },
  )

  it.each([
    ['no cookie', undefined],
    ["another user's cookie", 'v1.0:v1.0:user-2'],
    ['an unknown version', 'v0.9:v0.9:user-1'],
    ['a mixed pair', 'v1.1:v1.0:user-1'],
    ['a mixed pair with a newer notice', 'v1.0:v1.2:user-1'],
  ])('redirects the running session for %s', (_label, cookieValue) => {
    expect(run('/app/quiz/session/abc', PREVIOUS).result).toBeNull()

    expect(run('/app/quiz/session/abc', cookieValue).targets).toEqual(['/auth/consent-refresh'])
  })

  it.each([
    '/app/invigilation',
    '/app/invigilation/',
    '/app/invigilation-x',
    '/app/admin',
    '/app/internal-exam',
  ])('redirects %s although the page of one exam session passes', (pathname) => {
    expect(run(SITTING_PATH, PREVIOUS).result).toBeNull()

    expect(run(pathname, PREVIOUS).targets).toEqual(['/auth/consent-refresh'])
  })

  it.each([
    ["another user's cookie", 'v1.0:v1.0:user-2'],
    ['an unknown version', 'v0.9:v0.9:user-1'],
    ['a mixed pair', 'v1.1:v1.0:user-1'],
  ])('redirects the page of one exam session for %s', (_label, cookieValue) => {
    expect(run(SITTING_PATH, PREVIOUS).result).toBeNull()

    expect(run(SITTING_PATH, cookieValue).targets).toEqual(['/auth/consent-refresh'])
  })

  it('redirects a path that only starts with the letters of the session path', () => {
    expect(run('/app/quiz/session', PREVIOUS).result).toBeNull()

    expect(run('/app/quiz/sessions-x', PREVIOUS).targets).toEqual(['/auth/consent-refresh'])
  })
})
