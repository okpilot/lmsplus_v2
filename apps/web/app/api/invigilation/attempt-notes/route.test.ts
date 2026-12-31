import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const NO_STORE = 'private, no-store'

const m = vi.hoisted(() => ({
  getClaims: vi.fn(),
  rpc: vi.fn(),
  cookies: {} as Record<string, string>,
  adminTouched: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getClaims: m.getClaims },
    rpc: m.rpc,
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

function noteRow(over: Record<string, unknown> = {}) {
  return {
    id: 'n-1',
    note: 'Candidate looked at a phone',
    author_id: USER_ID,
    author_name: 'Ann Instructor',
    created_at: '2026-11-20T09:41:07Z',
    edited_at: null,
    edited_by_name: null,
    total_count: 1,
    ...over,
  }
}

const request = (qs = `?sessionId=${SESSION}`) =>
  new Request(`http://localhost/api/invigilation/attempt-notes${qs}`) as never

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

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  signedIn()
  m.rpc.mockResolvedValue({ data: [noteRow()], error: null })
})

describe('GET /api/invigilation/attempt-notes (A17)', () => {
  it('is force-dynamic', () => {
    expect(dynamic).toBe('force-dynamic')
  })

  it('returns 401 unauthenticated with no session, before any RPC', async () => {
    m.getClaims.mockResolvedValue({ data: null, error: null })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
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
    ['other-user', buildConsentCookieValue('22222222-2222-4222-8222-222222222222')],
  ])('returns 403 consent_required for a %s consent cookie', async (_n, value) => {
    if (value === undefined) delete m.cookies[CONSENT_COOKIE]
    else m.cookies[CONSENT_COOKIE] = value
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'consent_required' })
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['no query', ''],
    ['non-uuid sessionId', '?sessionId=nope'],
    ['extra key', `?sessionId=${SESSION}&x=1`],
    ['repeated sessionId', `?sessionId=${SESSION}&sessionId=${SESSION}`],
  ])('returns 400 invalid_input for %s without calling the RPC', async (_n, qs) => {
    const res = await GET(request(qs))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_input' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it('calls list_attempt_notes with exactly { p_session_id } on the user client', async () => {
    await GET(request())
    expect(m.rpc).toHaveBeenCalledTimes(1)
    expect(m.rpc).toHaveBeenCalledWith('list_attempt_notes', { p_session_id: SESSION })
    expect(m.adminTouched).not.toHaveBeenCalled()
  })

  it('returns 200 with the exact note shape and totalCount', async () => {
    m.rpc.mockResolvedValue({
      data: [
        noteRow({ total_count: 2 }),
        noteRow({
          id: 'n-2',
          note: 'Second',
          author_id: 'u-2',
          author_name: 'Bob Admin',
          edited_at: '2026-11-20T09:50:00Z',
          edited_by_name: 'Bob Admin',
          total_count: 2,
        }),
      ],
      error: null,
    })
    const res = await GET(request())
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(await res.json()).toEqual({
      notes: [
        {
          id: 'n-1',
          text: 'Candidate looked at a phone',
          authorId: USER_ID,
          authorName: 'Ann Instructor',
          createdAt: '2026-11-20T09:41:07Z',
          editedAt: null,
          editedByName: null,
        },
        {
          id: 'n-2',
          text: 'Second',
          authorId: 'u-2',
          authorName: 'Bob Admin',
          createdAt: '2026-11-20T09:41:07Z',
          editedAt: '2026-11-20T09:50:00Z',
          editedByName: 'Bob Admin',
        },
      ],
      totalCount: 2,
    })
  })

  it('returns notes [] and totalCount 0 for an empty result', async () => {
    m.rpc.mockResolvedValue({ data: [], error: null })
    const res = await GET(request())
    expect(await res.json()).toEqual({ notes: [], totalCount: 0 })
  })

  it.each([
    ['not_authenticated', 401, { error: 'unauthenticated' }],
    ['not_staff', 403, { error: 'forbidden' }],
    ['invalid_input', 400, { error: 'invalid_input' }],
    ['sitting_not_found', 404, { error: 'not_found' }],
  ])('maps RPC token %s to %i %j', async (token, status, body) => {
    m.rpc.mockResolvedValue({ data: null, error: { message: token } })
    const res = await GET(request())
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual(body)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })

  it.each(['PGRST301', 'PGRST303'])('treats %s as unauthenticated', async (code) => {
    m.rpc.mockResolvedValue({ data: null, error: { message: 'JWT expired', code } })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
  })

  it('returns 500 server_error for any other RPC error, logs it, leaks no message', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: 'secret-db-detail' } })
    const res = await GET(request())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('secret-db-detail')
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })

  it('sets Cache-Control private, no-store and no CORS headers on every branch', async () => {
    const responses = [await GET(request()), await GET(request('?x=1'))]
    m.rpc.mockResolvedValue({ data: null, error: { message: 'x' } })
    responses.push(await GET(request()))
    m.getClaims.mockResolvedValue({ data: null, error: null })
    responses.push(await GET(request()))
    for (const r of responses) {
      expect(r.headers.get('Cache-Control')).toBe(NO_STORE)
      expect([...r.headers.keys()].some((k) => k.startsWith('access-control-'))).toBe(false)
    }
  })

  it('never puts an RPC error message in a response body', async () => {
    for (const message of ['secret-1', 'not_staff', 'sitting_not_found']) {
      m.rpc.mockResolvedValue({ data: null, error: { message } })
      expect(await (await GET(request())).text()).not.toContain('secret-1')
    }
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
