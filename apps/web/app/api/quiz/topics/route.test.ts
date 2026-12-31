import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '00000000-0000-4000-a000-000000000001'
const NO_STORE = 'private, no-store'

const m = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getTopics: vi.fn(),
  capture: vi.fn(),
  cookies: {} as Record<string, string>,
  adminTouched: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ auth: { getClaims: m.getClaims } }),
}))
vi.mock('@repo/db/admin', () => ({
  get adminClient() {
    m.adminTouched()
    return {}
  },
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name in m.cookies ? { value: m.cookies[name] } : undefined),
  }),
}))
vi.mock('@sentry/nextjs', () => ({ captureException: m.capture }))
vi.mock('@/lib/queries/quiz-subject-queries', () => ({ getTopicsWithSubtopics: m.getTopics }))

import { dynamic, GET } from './route'

const TREE = [
  {
    id: 't-a',
    code: 'A',
    name: 'Topic A',
    questionCount: 2,
    subtopics: [{ id: 'st-a1', code: 'A1', name: 'Sub A1', questionCount: 2 }],
  },
]

const request = (qs = `?subjectId=${SUBJECT}`) =>
  new Request(`http://localhost/api/quiz/topics${qs}`) as never

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.getClaims.mockResolvedValue({
    data: {
      claims: {
        sub: USER_ID,
        email: 'a@b.c',
        role: 'authenticated',
        amr: [{ method: 'password' }],
      },
    },
    error: null,
  })
  m.cookies = { [CONSENT_COOKIE]: buildConsentCookieValue(USER_ID) }
  m.getTopics.mockResolvedValue(TREE)
})

describe('GET /api/quiz/topics', () => {
  it('is force-dynamic', () => {
    expect(dynamic).toBe('force-dynamic')
  })

  it('returns 401 unauthenticated with no session, before any read', async () => {
    m.getClaims.mockResolvedValue({ data: null, error: null })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.getTopics).not.toHaveBeenCalled()
  })

  it('returns 401 for a sign-in by mailed code, before any read', async () => {
    m.getClaims.mockResolvedValue({
      data: {
        claims: { sub: USER_ID, role: 'authenticated', amr: [{ method: 'otp' }] },
      },
      error: null,
    })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
    expect(m.getTopics).not.toHaveBeenCalled()
  })

  it('returns 403 consent_required without a valid consent cookie', async () => {
    delete m.cookies[CONSENT_COOKIE]
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'consent_required' })
    expect(m.getTopics).not.toHaveBeenCalled()
  })

  it.each([
    ['missing subjectId', ''],
    ['non-uuid subjectId', '?subjectId=nope'],
    ['extra key', `?subjectId=${SUBJECT}&x=1`],
    ['repeated subjectId', `?subjectId=${SUBJECT}&subjectId=${SUBJECT}`],
  ])('returns 400 for %s without reading topics', async (_n, qs) => {
    const res = await GET(request(qs))
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.getTopics).not.toHaveBeenCalled()
  })

  it('returns 200 with the topic tree for the requested subject', async () => {
    const res = await GET(request())
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(await res.json()).toEqual({ topics: TREE })
    expect(m.getTopics).toHaveBeenCalledWith(SUBJECT)
    expect(m.adminTouched).not.toHaveBeenCalled()
  })

  it('returns 200 with an empty list when the subject has no visible topics', async () => {
    m.getTopics.mockResolvedValue([])
    const res = await GET(request())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ topics: [] })
  })

  it('returns 500 server_error on a query failure, logs and reports it, leaks no detail', async () => {
    const failure = new Error('secret-db-detail')
    m.getTopics.mockRejectedValue(failure)
    const res = await GET(request())
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret-db-detail')
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.capture).toHaveBeenCalledWith(failure)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('secret-db-detail')
  })

  it('returns the server_error body on a query failure', async () => {
    m.getTopics.mockRejectedValue(new Error('x'))
    const res = await GET(request())
    expect(await res.json()).toEqual({ error: 'server_error' })
  })

  it('returns 401 unauthenticated, with no Sentry report, when the query failed on an expired JWT', async () => {
    m.getTopics.mockRejectedValue(
      new Error('Failed to fetch topics: JWT expired', {
        cause: { message: 'JWT expired', code: 'PGRST303' },
      }),
    )
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.capture).not.toHaveBeenCalled()
  })

  it('returns 500 server_error when the query failure cause has no auth code', async () => {
    const failure = new Error('Failed to fetch topics: boom', {
      cause: { message: 'boom' },
    })
    m.getTopics.mockRejectedValue(failure)
    const res = await GET(request())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
    expect(m.capture).toHaveBeenCalledWith(failure)
  })

  it('sets no CORS headers on any branch', async () => {
    const responses = [await GET(request()), await GET(request('?x=1'))]
    m.getTopics.mockRejectedValue(new Error('x'))
    responses.push(await GET(request()))
    for (const r of responses) {
      expect([...r.headers.keys()].some((k) => k.startsWith('access-control-'))).toBe(false)
    }
  })
})

describe('consent to the version before', () => {
  it.each([
    ['the version before', 'v1.0:v1.0'],
    ['an unknown version', 'v0.9:v0.9'],
  ])('is refused for %s', async (_n, versions) => {
    m.cookies = { [CONSENT_COOKIE]: `${versions}:${USER_ID}` }
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'consent_required' })
  })
})
