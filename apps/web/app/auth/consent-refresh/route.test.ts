import { NextRequest, type NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkConsentGate } from '@/lib/consent/consent-gate'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import { GET, POST } from './route'

const { mockVerifySessionUser, mockCheckConsent, mockGetUser, mockRpc, client } = vi.hoisted(() => {
  const mockGetUser = vi.fn()
  const mockRpc = vi.fn()
  return {
    mockVerifySessionUser: vi.fn(),
    mockCheckConsent: vi.fn(),
    mockGetUser,
    mockRpc,
    client: { auth: { getUser: mockGetUser }, rpc: mockRpc },
  }
})

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => client,
}))

vi.mock('@/lib/auth/verify-session-user', () => ({
  verifySessionUser: mockVerifySessionUser,
}))

// The cookie values are the real ones; only the answer of the database is faked.
vi.mock('@/lib/consent/check-consent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/consent/check-consent')>()),
  checkConsentStatus: mockCheckConsent,
}))

function makeRequest(url: string, consentCookie?: string, method = 'GET') {
  const headers: Record<string, string> = consentCookie
    ? { cookie: `${CONSENT_COOKIE}=${consentCookie}` }
    : {}
  return new NextRequest(url, { method, headers })
}

/** The person has accepted the pair before the current one (notice v1.0) and no other. */
function onlyPreviousAccepted() {
  mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
  mockCheckConsent.mockImplementation(async (_client: unknown, versions?: { privacy: string }) =>
    versions?.privacy === 'v1.0' ? 'satisfied' : 'required',
  )
}

/** What the database answers when the app asks for an open internal exam. */
function examLookup(data: unknown[] | null, error: { message: string } | null = null) {
  mockRpc.mockReturnValue({ abortSignal: () => Promise.resolve({ data, error }) })
}

const noOpenExam = () => examLookup([])
const openExam = () => examLookup([{ session_id: '00000000-0000-4000-a000-0000000000a1' }])

/** True when the proxy lets the browser through to the redirect target with the cookie it got. */
function proxyLetsPass(response: Response, cookieValue: string | undefined) {
  const target = new URL(response.headers.get('location') ?? '')
  const gate = checkConsentGate({
    userId: 'user-1',
    cookieValue,
    pathname: target.pathname,
    nextPath: null,
    requestUrl: target.href,
    redirectWithCookies: () => new Response(null),
  })
  return gate === null
}

function answerOf(response: Response & { cookies: NextResponse['cookies'] }) {
  const location = new URL(response.headers.get('location') ?? '')
  return {
    status: response.status,
    path: location.pathname,
    next: location.searchParams.get('next'),
    cookie: response.cookies.get(CONSENT_COOKIE)?.value,
  }
}

describe('GET /auth/consent-refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('redirects to / when no session exists', async () => {
    mockVerifySessionUser.mockResolvedValue(null)

    const response = await GET(makeRequest('http://localhost:3000/auth/consent-refresh'))

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/')
    expect(mockCheckConsent).not.toHaveBeenCalled()
  })

  it('checks consent on the same client that verified the session', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('satisfied')

    await GET(makeRequest('http://localhost:3000/auth/consent-refresh'))

    expect(mockVerifySessionUser).toHaveBeenCalledWith(client)
    expect(mockCheckConsent.mock.calls[0]?.[0]).toBe(client)
  })

  it('continues to /consent for a verified user whose getUser lookup fails', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: new Error('session missing') })
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('required')

    const response = await GET(makeRequest('http://localhost:3000/auth/consent-refresh'))

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/consent')
  })

  it('redirects to /consent carrying next when consent is required', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('required')

    const response = await GET(
      makeRequest('http://localhost:3000/auth/consent-refresh?next=%2Fapp%2Fquiz'),
    )

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/consent')
    expect(location.searchParams.get('next')).toBe('/app/quiz')
  })

  it('redirects to the requested next path with a user-bound cookie when consent is satisfied', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(
      makeRequest('http://localhost:3000/auth/consent-refresh?next=%2Fapp%2Fquiz'),
    )

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/app/quiz')
    expect(response.cookies.get(CONSENT_COOKIE)?.value).toBe('v1.0:v1.1:user-1')
  })

  it('goes on to the page when the request already has the cookie of the current version', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(
      makeRequest(
        'http://localhost:3000/auth/consent-refresh?next=%2Fapp%2Fquiz',
        'v1.0:v1.1:user-1',
      ),
    )

    expect(answerOf(response)).toEqual({
      status: 307,
      path: '/app/quiz',
      next: null,
      cookie: 'v1.0:v1.1:user-1',
    })
  })

  it('falls back to /app/dashboard when consent is satisfied and no next was requested', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(makeRequest('http://localhost:3000/auth/consent-refresh'))

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/app/dashboard')
  })

  it('falls back to /app/dashboard when the requested next path is an open redirect', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(
      makeRequest('http://localhost:3000/auth/consent-refresh?next=%2F%2Fevil.example'),
    )

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/app/dashboard')
  })

  it('falls back to /app/dashboard when the requested next path is outside /app', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await GET(
      makeRequest('http://localhost:3000/auth/consent-refresh?next=%2Fauth%2Fcallback'),
    )

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/app/dashboard')
  })
})

describe('POST /auth/consent-refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('replays a redirected Server Action POST to next with a 307 and the user-bound cookie when consent is satisfied', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('satisfied')

    const response = await POST(
      makeRequest(
        'http://localhost:3000/auth/consent-refresh?next=%2Fapp%2Fquiz',
        undefined,
        'POST',
      ),
    )

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/app/quiz')
    expect(response.cookies.get(CONSENT_COOKIE)?.value).toBe('v1.0:v1.1:user-1')
  })

  it('redirects a Server Action POST to /consent when consent is required', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
    mockCheckConsent.mockResolvedValue('required')

    const response = await POST(
      makeRequest(
        'http://localhost:3000/auth/consent-refresh?next=%2Fapp%2Fquiz',
        undefined,
        'POST',
      ),
    )

    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/consent')
    expect(location.searchParams.get('next')).toBe('/app/quiz')
  })
})

describe('a person who accepted only the version before', () => {
  const URL_WITH_NEXT = 'http://localhost:3000/auth/consent-refresh?next=%2Fapp%2Fquiz'
  const ON_TO_NEXT = { status: 307, path: '/app/quiz', next: null, cookie: 'v1.0:v1.0:user-1' }
  const TO_NOTICE = { status: 307, path: '/consent', next: '/app/quiz' }

  beforeEach(() => {
    vi.clearAllMocks()
    onlyPreviousAccepted()
    noOpenExam()
  })

  it.each([
    ['GET', 'no consent cookie', GET, undefined],
    ['GET', 'the cookie of another user', GET, 'v1.0:v1.0:user-2'],
    ['POST', 'no consent cookie', POST, undefined],
    ['POST', 'the cookie of another user', POST, 'v1.0:v1.0:user-2'],
  ])(
    'goes on to the page once on %s with %s, and to the notice when it comes back',
    async (method, _cookie, handler, cookie) => {
      const first = answerOf(await handler(makeRequest(URL_WITH_NEXT, cookie, method)))
      expect(first).toEqual(ON_TO_NEXT)

      // The proxy refused the page: the browser returns with the cookie that it got.
      const second = answerOf(await handler(makeRequest(URL_WITH_NEXT, first.cookie, method)))
      expect(second).toMatchObject(TO_NOTICE)
    },
  )

  it('goes to the dashboard when no page was asked for', async () => {
    const response = await GET(makeRequest('http://localhost:3000/auth/consent-refresh'))

    expect(answerOf(response)).toEqual({ ...ON_TO_NEXT, path: '/app/dashboard' })
  })

  const SITTING = '/app/invigilation/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

  it.each([
    ['GET', '/app/quiz/session', GET],
    ['GET', '/app/quiz/session?id=abc', GET],
    ['GET', '/app/exam-running', GET],
    ['GET', SITTING, GET],
    ['POST', '/app/quiz/session?id=abc', POST],
  ])(
    'does not interrupt a %s for %s when the request already has the cookie of the version before',
    async (method, next, handler) => {
      openExam()
      const url = `http://localhost:3000/auth/consent-refresh?next=${encodeURIComponent(next)}`

      const response = await handler(makeRequest(url, ON_TO_NEXT.cookie, method))

      const target = new URL(response.headers.get('location') ?? '')
      expect(target.pathname + target.search).toBe(next)
      expect(response.cookies.get(CONSENT_COOKIE)?.value).toBe(ON_TO_NEXT.cookie)
      expect(proxyLetsPass(response, response.cookies.get(CONSENT_COOKIE)?.value)).toBe(true)

      // The same request from a person with no consent at all.
      mockCheckConsent.mockResolvedValue('required')
      const refused = answerOf(await handler(makeRequest(url, ON_TO_NEXT.cookie, method)))
      expect(refused).toMatchObject({ path: '/consent', next })
      expect(mockRpc).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['another page', '/app/quiz'],
    ['a page with a running quiz only in its query', '/app/quiz?from=/app/quiz/session'],
    ['no page', null],
  ])(
    'sends a refused request for %s to the open internal exam, and to the notice without one',
    async (_label, next) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const query = next ? `?next=${encodeURIComponent(next)}` : ''
      const url = `http://localhost:3000/auth/consent-refresh${query}`
      const refused = (method = 'GET') => makeRequest(url, ON_TO_NEXT.cookie, method)

      openExam()
      expect(answerOf(await GET(refused()))).toMatchObject({
        status: 307,
        path: '/app/exam-running',
      })
      // A redirected Server Action cannot be sent to another page.
      expect(answerOf(await POST(refused('POST')))).toMatchObject({ path: '/consent', next })

      examLookup(null, { message: 'boom' })
      expect(answerOf(await GET(refused()))).toMatchObject({ path: '/consent', next })

      noOpenExam()
      expect(answerOf(await GET(refused()))).toMatchObject({ path: '/consent', next })
    },
  )
})
