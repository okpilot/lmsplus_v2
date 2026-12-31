import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const Q1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const Q2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const Q_ABSENT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const NO_STORE = 'private, no-store'

const m = vi.hoisted(() => ({
  getClaims: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  cookies: {} as Record<string, string>,
  adminTouched: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getClaims: m.getClaims },
    rpc: m.rpc,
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

const request = (qs = `?sessionId=${SESSION}&questionId=${Q1}`) =>
  new Request(`http://localhost/api/quiz/session-answer${qs}`) as never

function signedIn() {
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
}

function progress(over: Record<string, unknown> = {}) {
  return {
    status: 'open',
    mode: 'quick_quiz',
    current_index: 1,
    pinned_question_ids: [],
    active_device_id: null,
    answers: [
      { question_id: Q1, answer: { selected: 'a' }, time_spent_ms: 10, answered_at: 'x' },
      { question_id: Q2, answer: { selected: 'b' }, time_spent_ms: 20, answered_at: 'y' },
    ],
    ...over,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.cookies = {}
  signedIn()
  m.rpc.mockResolvedValue({ data: progress(), error: null })
})

describe('GET /api/quiz/session-answer', () => {
  it('returns 401 with no-store when there is no session', async () => {
    m.getClaims.mockResolvedValue({ data: null, error: null })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.rpc).not.toHaveBeenCalled()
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
    expect(m.rpc).not.toHaveBeenCalled()
  })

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
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['missing sessionId', `?questionId=${Q1}`],
    ['missing questionId', `?sessionId=${SESSION}`],
    ['both missing', ''],
    ['non-uuid sessionId', `?sessionId=nope&questionId=${Q1}`],
    ['non-uuid questionId', `?sessionId=${SESSION}&questionId=nope`],
    ['empty questionId', `?sessionId=${SESSION}&questionId=`],
    ['duplicate sessionId', `?sessionId=${SESSION}&sessionId=${SESSION}&questionId=${Q1}`],
    ['duplicate questionId', `?sessionId=${SESSION}&questionId=${Q1}&questionId=${Q2}`],
    ['array bracket questionId', `?sessionId=${SESSION}&questionId[]=${Q1}`],
  ])('returns 400 invalid_request for %s without calling the RPC', async (_n, qs) => {
    const res = await GET(request(qs))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it('returns the answer of the asked question only, with status', async () => {
    const res = await GET(request(`?sessionId=${SESSION}&questionId=${Q2}`))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toEqual({ status: 'open', answer: { selected: 'b' } })
    expect(Object.keys(body).sort()).toEqual(['answer', 'status'])
    expect(JSON.stringify(body)).not.toContain(Q1)
    expect(m.rpc).toHaveBeenCalledWith('get_quiz_progress', { p_session_id: SESSION })
    expect(m.from).not.toHaveBeenCalled()
  })

  it('matches an upper-case questionId to the stored lower-case row', async () => {
    const res = await GET(request(`?sessionId=${SESSION}&questionId=${Q2.toUpperCase()}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'open', answer: { selected: 'b' } })
  })

  it('returns 404 not_found for a Discovery session that holds an answer for the asked question', async () => {
    m.rpc.mockResolvedValue({ data: progress({ mode: 'discovery' }), error: null })
    const res = await GET(request())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })

  it('returns answer null when the session holds no row for a valid questionId', async () => {
    const res = await GET(request(`?sessionId=${SESSION}&questionId=${Q_ABSENT}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'open', answer: null })
  })

  it('returns answer null when the stored answer is NULL (viewed, unanswered)', async () => {
    m.rpc.mockResolvedValue({
      data: progress({ answers: [{ question_id: Q1, answer: null, time_spent_ms: 0 }] }),
      error: null,
    })
    expect(await (await GET(request())).json()).toEqual({ status: 'open', answer: null })
  })

  it.each(['open', 'saved', 'ended', 'discarded'])('passes status %s through', async (status) => {
    m.rpc.mockResolvedValue({ data: progress({ status, answers: [] }), error: null })
    expect(await (await GET(request())).json()).toEqual({ status, answer: null })
  })

  it('never leaks other questions or key fields in the body', async () => {
    m.rpc.mockResolvedValue({
      data: progress({
        answers: [
          {
            question_id: Q1,
            answer: { selected: 'a' },
            correct_option_id: 'zzz',
            time_spent_ms: 1,
          },
          { question_id: Q2, answer: { selected: 'b' }, time_spent_ms: 2 },
        ],
      }),
      error: null,
    })
    const text = JSON.stringify(await (await GET(request())).json())
    expect(text).not.toContain('zzz')
    expect(text).not.toContain('correct')
    expect(text).not.toContain(Q2)
    expect(text).not.toContain('"b"')
  })

  it.each([
    ['not_authenticated', 401, 'unauthenticated'],
    ['session_not_found', 404, 'not_found'],
    ['user_not_found_or_inactive', 404, 'not_found'],
  ])('maps RPC error %s to %i', async (message, status, error) => {
    m.rpc.mockResolvedValue({ data: null, error: { message } })
    const res = await GET(request())
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual({ error })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })

  it.each(['PGRST301', 'PGRST303'])('maps RPC error code %s to 401', async (code) => {
    m.rpc.mockResolvedValue({ data: null, error: { message: 'JWT expired', code } })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
  })

  it('returns 500 server_error, logs [session-answer], and leaks no message on another RPC error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rpc.mockResolvedValue({ data: null, error: { message: 'secret-db-detail' } })
    const res = await GET(request())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
    expect(spy).toHaveBeenCalled()
    expect(String(spy.mock.calls[0]?.[0])).toContain('[session-answer]')
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })

  it.each([
    ['null payload', null],
    ['unknown status', { status: 'weird', answers: [] }],
    ['answers not an array', { status: 'open', answers: 'x' }],
    ['answer row without question_id', { status: 'open', answers: [{ answer: 1 }] }],
  ])('returns 500 server_error and logs on a malformed payload (%s)', async (_n, data) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rpc.mockResolvedValue({ data, error: null })
    const res = await GET(request())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
    expect(String(spy.mock.calls[0]?.[0])).toContain('[session-answer]')
  })

  it('sets no-store on every status and no CORS headers', async () => {
    const responses = [await GET(request()), await GET(request(''))]
    m.rpc.mockResolvedValue({ data: null, error: { message: 'session_not_found' } })
    responses.push(await GET(request()))
    m.rpc.mockResolvedValue({ data: null, error: { message: 'x' } })
    responses.push(await GET(request()))
    m.getClaims.mockResolvedValue({ data: null, error: null })
    responses.push(await GET(request()))
    expect(responses.map((r) => r.status)).toEqual([200, 400, 404, 500, 401])
    for (const r of responses) {
      expect(r.headers.get('Cache-Control')).toBe(NO_STORE)
      expect([...r.headers.keys()].some((k) => k.startsWith('access-control-'))).toBe(false)
    }
  })

  it('is force-dynamic', () => {
    expect(dynamic).toBe('force-dynamic')
  })

  it('never touches the admin client', async () => {
    await GET(request())
    expect(m.adminTouched).not.toHaveBeenCalled()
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
