import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const m = vi.hoisted(() => ({
  getClaims: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  is: vi.fn(),
  maybeSingle: vi.fn(),
  cookies: {} as Record<string, string>,
  adminTouched: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getClaims: m.getClaims },
    from: m.from,
  }),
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

import { dynamic, GET } from './route'

const request = (qs = `?sessionId=${SESSION}`) =>
  new Request(`http://localhost/api/internal-exam/session-status${qs}`) as never

function signedIn() {
  m.getClaims.mockResolvedValue({
    data: { claims: { sub: USER_ID, email: 'a@b.c', role: 'authenticated' } },
    error: null,
  })
  m.cookies = { [CONSENT_COOKIE]: buildConsentCookieValue(USER_ID) }
}

function row(over: Record<string, unknown> = {}) {
  return { id: SESSION, extra_seconds: 0, ended_at: null, mode: 'internal_exam', ...over }
}

beforeEach(() => {
  vi.resetAllMocks()
  m.cookies = {}
  signedIn()
  const chain = { select: m.select, eq: m.eq, is: m.is, maybeSingle: m.maybeSingle }
  m.from.mockReturnValue(chain)
  m.select.mockReturnValue(chain)
  m.eq.mockReturnValue(chain)
  m.is.mockReturnValue(chain)
  m.maybeSingle.mockResolvedValue({ data: row(), error: null })
})

describe('GET /api/internal-exam/session-status', () => {
  // AC 1
  it('returns 401 with Cache-Control private, no-store when there is no session', async () => {
    m.getClaims.mockResolvedValue({ data: null, error: null })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(m.from).not.toHaveBeenCalled()
  })

  // AC 2
  it('returns 403 recovery_pending with __recovery_pending=1', async () => {
    m.cookies.__recovery_pending = '1'
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'recovery_pending' })
    expect(m.from).not.toHaveBeenCalled()
  })

  // AC 2
  it.each([
    ['missing', undefined],
    ['stale', `v0:v0:${USER_ID}`],
    ['other-user', buildConsentCookieValue(OTHER_ID)],
  ])('returns 403 consent_required for a %s consent cookie', async (_n, value) => {
    if (value === undefined) delete m.cookies[CONSENT_COOKIE]
    else m.cookies[CONSENT_COOKIE] = value
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'consent_required' })
    expect(m.from).not.toHaveBeenCalled()
  })

  // AC 2
  it('answers 401 before 403 and recovery before consent', async () => {
    m.getClaims.mockResolvedValue({ data: null, error: null })
    m.cookies = { __recovery_pending: '1' }
    expect((await GET(request())).status).toBe(401)
    signedIn()
    m.cookies = { __recovery_pending: '1' }
    expect(await (await GET(request())).json()).toEqual({ error: 'recovery_pending' })
  })

  // AC 3
  it.each([
    ['missing', ''],
    ['empty', '?sessionId='],
    ['non-uuid', '?sessionId=not-a-uuid'],
    ['repeated', `?sessionId=${SESSION}&sessionId=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`],
    ['array bracket', `?sessionId[]=${SESSION}`],
  ])('returns 400 invalid_request for a %s sessionId without selecting', async (_n, qs) => {
    const res = await GET(request(qs))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(m.from).not.toHaveBeenCalled()
    expect(m.maybeSingle).not.toHaveBeenCalled()
  })

  // AC 4, 27a
  it('returns exactly extraSeconds, ended and the time of the server, selecting only the caller own live row', async () => {
    m.maybeSingle.mockResolvedValue({
      data: row({ extra_seconds: 600, ended_at: null }),
      error: null,
    })
    const before = Date.now()
    const res = await GET(request())
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toEqual({ extraSeconds: 600, ended: false, now: expect.any(Number) })
    expect(body.now).toBeGreaterThanOrEqual(before)
    expect(body.now).toBeLessThanOrEqual(Date.now())
    expect(Object.keys(body).sort()).toEqual(['ended', 'extraSeconds', 'now'])
    expect(m.from).toHaveBeenCalledWith('quiz_sessions')
    expect(m.select).toHaveBeenCalledWith('id, extra_seconds, ended_at, mode')
    expect(m.eq).toHaveBeenCalledWith('id', SESSION)
    expect(m.eq).toHaveBeenCalledWith('student_id', USER_ID)
    expect(m.is).toHaveBeenCalledWith('deleted_at', null)
  })

  // AC 4
  it('maps a non-null ended_at to ended true', async () => {
    m.maybeSingle.mockResolvedValue({
      data: row({ ended_at: '2026-12-03T10:00:00.000Z' }),
      error: null,
    })
    expect(await (await GET(request())).json()).toEqual({
      extraSeconds: 0,
      ended: true,
      now: expect.any(Number),
    })
  })

  // AC 4, 27a
  it('ignores extra query parameters: the student_id predicate is always the caller', async () => {
    const res = await GET(request(`?sessionId=${SESSION}&student_id=${OTHER_ID}&extra=1`))
    expect(res.status).toBe(200)
    expect(m.eq).toHaveBeenCalledWith('student_id', USER_ID)
    expect(m.eq).not.toHaveBeenCalledWith('student_id', OTHER_ID)
  })

  // AC 5
  it('returns 404 not_found when the select returns no row', async () => {
    m.maybeSingle.mockResolvedValue({ data: null, error: null })
    const res = await GET(request())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  // AC 5
  it('returns 404 not_found for a session whose mode is not internal_exam', async () => {
    m.maybeSingle.mockResolvedValue({ data: row({ mode: 'mock_exam' }), error: null })
    const res = await GET(request())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  // AC 5
  it('returns 500 server_error, logs, and leaks no message on a generic select error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.maybeSingle.mockResolvedValue({ data: null, error: { message: 'secret-db-detail' } })
    const res = await GET(request())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
    expect(spy).toHaveBeenCalled()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  // AC 5
  it.each([
    ['PGRST301', { message: 'JWT expired', code: 'PGRST301' }],
    ['PGRST303', { message: 'JWT invalid', code: 'PGRST303' }],
  ])('returns 401 unauthenticated for %s', async (_n, error) => {
    m.maybeSingle.mockResolvedValue({ data: null, error })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
  })

  // AC 6
  it('sets Cache-Control private, no-store on every status and no CORS headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const responses = [await GET(request())]
    responses.push(await GET(request('')))
    m.maybeSingle.mockResolvedValue({ data: null, error: null })
    responses.push(await GET(request()))
    m.maybeSingle.mockResolvedValue({ data: null, error: { message: 'x' } })
    responses.push(await GET(request()))
    m.getClaims.mockResolvedValue({ data: null, error: null })
    responses.push(await GET(request()))
    expect(responses.map((r) => r.status)).toEqual([200, 400, 404, 500, 401])
    for (const r of responses) {
      expect(r.headers.get('Cache-Control')).toBe('private, no-store')
      expect([...r.headers.keys()].some((k) => k.startsWith('access-control-'))).toBe(false)
    }
  })

  // AC 6
  it('is force-dynamic', () => {
    expect(dynamic).toBe('force-dynamic')
  })

  // AC 6
  it('never touches the admin client', async () => {
    await GET(request())
    expect(m.adminTouched).not.toHaveBeenCalled()
  })
})

describe('consent to the version before', () => {
  it('is answered, and an unknown version is refused', async () => {
    m.cookies = { [CONSENT_COOKIE]: `v1.0:v1.0:${USER_ID}` }
    expect((await GET(request())).status).toBe(200)

    m.cookies = { [CONSENT_COOKIE]: `v0.9:v0.9:${USER_ID}` }
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'consent_required' })
  })
})
