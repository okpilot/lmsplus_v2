import { NextRequest, type NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import { GET, POST } from './route'

const { mockVerifySessionUser, mockCheckConsent, mockGetUser, client } = vi.hoisted(() => {
  const mockGetUser = vi.fn()
  return {
    mockVerifySessionUser: vi.fn(),
    mockCheckConsent: vi.fn(),
    mockGetUser,
    client: { auth: { getUser: mockGetUser } },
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

function makeRequest(url: string, consentCookie?: string) {
  const headers: Record<string, string> = consentCookie
    ? { cookie: `${CONSENT_COOKIE}=${consentCookie}` }
    : {}
  return new NextRequest(url, { headers })
}

/** The person has accepted the pair before the current one (notice v1.0) and no other. */
function onlyPreviousAccepted() {
  mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
  mockCheckConsent.mockImplementation(async (_client: unknown, versions?: { privacy: string }) =>
    versions?.privacy === 'v1.0' ? 'satisfied' : 'required',
  )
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
      makeRequest('http://localhost:3000/auth/consent-refresh?next=%2Fapp%2Fquiz'),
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
      makeRequest('http://localhost:3000/auth/consent-refresh?next=%2Fapp%2Fquiz'),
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
  })

  it.each([
    ['GET', 'no consent cookie', GET, undefined],
    ['GET', 'the cookie of another user', GET, 'v1.0:v1.0:user-2'],
    ['POST', 'no consent cookie', POST, undefined],
    ['POST', 'the cookie of another user', POST, 'v1.0:v1.0:user-2'],
  ])(
    'goes on to the page once on %s with %s, and to the notice when it comes back',
    async (_method, _cookie, handler, cookie) => {
      const first = answerOf(await handler(makeRequest(URL_WITH_NEXT, cookie)))
      expect(first).toEqual(ON_TO_NEXT)

      // The proxy refused the page: the browser returns with the cookie that it got.
      const second = answerOf(await handler(makeRequest(URL_WITH_NEXT, first.cookie)))
      expect(second).toMatchObject(TO_NOTICE)
    },
  )

  it('goes to the dashboard when no page was asked for', async () => {
    const response = await GET(makeRequest('http://localhost:3000/auth/consent-refresh'))

    expect(answerOf(response)).toEqual({ ...ON_TO_NEXT, path: '/app/dashboard' })
  })
})
