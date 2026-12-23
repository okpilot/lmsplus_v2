import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const SITTING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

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

function row(over: Record<string, unknown> = {}) {
  return {
    id: ID_A,
    subject_id: 'subj',
    subject_name: 'Air Law',
    subject_short: '010',
    expires_at: '2026-11-29T23:00:00.000Z',
    issued_at: '2026-11-29T09:00:00.000Z',
    sitting_id: SITTING,
    sitting_scheduled_at: '2026-11-29T09:00:00.000Z',
    sitting_mode: 'remote',
    sitting_status: 'open',
    permitted_materials: 'none',
    admitted: false,
    ...over,
  }
}

const request = (qs = '') =>
  new Request(`http://localhost/api/internal-exam/entry-status${qs}`) as never

function signedIn() {
  m.getClaims.mockResolvedValue({
    data: { claims: { sub: USER_ID, email: 'a@b.c', role: 'authenticated' } },
    error: null,
  })
  m.cookies = { [CONSENT_COOKIE]: buildConsentCookieValue(USER_ID) }
}

beforeEach(() => {
  vi.resetAllMocks()
  m.cookies = {}
  signedIn()
  m.rpc.mockResolvedValue({ data: [row()], error: null })
})

describe('GET /api/internal-exam/entry-status', () => {
  it('returns 401 with Cache-Control private, no-store when there is no session', async () => {
    m.getClaims.mockResolvedValue({ data: null, error: null })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it('returns 403 recovery_pending with __recovery_pending=1', async () => {
    m.cookies.__recovery_pending = '1'
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'recovery_pending' })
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

  it('answers 401 before 403 and recovery before consent', async () => {
    m.getClaims.mockResolvedValue({ data: null, error: null })
    m.cookies = { __recovery_pending: '1' }
    expect((await GET(request())).status).toBe(401)
    signedIn()
    m.cookies = { __recovery_pending: '1' }
    expect(await (await GET(request())).json()).toEqual({ error: 'recovery_pending' })
  })

  it('maps RPC rows to exactly id, admitted and sittingStatus', async () => {
    m.rpc.mockResolvedValue({
      data: [row(), row({ id: ID_B, sitting_status: 'scheduled', admitted: true })],
      error: null,
    })
    const res = await GET(request())
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>[]
    expect(body).toEqual([
      { id: ID_A, admitted: false, sittingStatus: 'open' },
      { id: ID_B, admitted: true, sittingStatus: 'scheduled' },
    ])
    for (const r of body) expect(Object.keys(r)).toHaveLength(3)
    expect(m.rpc).toHaveBeenCalledWith('list_my_active_internal_exam_codes')
  })

  it('returns an empty array for an empty RPC result', async () => {
    m.rpc.mockResolvedValue({ data: [], error: null })
    const res = await GET(request())
    expect(await res.json()).toEqual([])
  })

  it('drops legacy, unknown-status, closed and cancelled rows', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rpc.mockResolvedValue({
      data: [
        row({ id: ID_A }),
        row({ id: ID_B, sitting_id: null, sitting_status: null, admitted: true }),
        row({ id: ID_C, sitting_status: 'paused' }),
        row({ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', sitting_status: 'closed' }),
        row({ id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', sitting_status: 'cancelled' }),
      ],
      error: null,
    })
    const body = (await (await GET(request())).json()) as { id: string }[]
    expect(body.map((r) => r.id)).toEqual([ID_A])
  })

  it('drops rows whose id coerces to empty', async () => {
    m.rpc.mockResolvedValue({
      data: [row({ id: null }), row({ id: '' }), row({ id: ID_B })],
      error: null,
    })
    const body = (await (await GET(request())).json()) as { id: string }[]
    expect(body.map((r) => r.id)).toEqual([ID_B])
  })

  it('returns a row whose id is not an RFC-variant uuid', async () => {
    const odd = '00000000-0000-0000-0000-000000000001'
    m.rpc.mockResolvedValue({ data: [row({ id: odd })], error: null })
    const body = (await (await GET(request())).json()) as { id: string }[]
    expect(body.map((r) => r.id)).toEqual([odd])
  })

  it('maps an unknown status like the page query: logged and omitted', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rpc.mockResolvedValue({ data: [row({ sitting_status: 'paused' })], error: null })
    expect(await (await GET(request())).json()).toEqual([])
    expect(spy).toHaveBeenCalled()
  })

  it('returns 500 server_error, logs, and leaks no RPC message on a generic RPC error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rpc.mockResolvedValue({ data: null, error: { message: 'secret-db-detail' } })
    const res = await GET(request())
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret-db-detail')
    expect(spy).toHaveBeenCalled()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('returns 403 inactive without logging for a deactivated student', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rpc.mockResolvedValue({ data: null, error: { message: 'user not found or inactive' } })
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'inactive' })
    expect(spy).not.toHaveBeenCalled()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it.each([
    ['not_authenticated message', { message: 'not_authenticated' }],
    ['PGRST301', { message: 'JWT expired', code: 'PGRST301' }],
    ['PGRST303', { message: 'JWT invalid', code: 'PGRST303' }],
  ])('returns 401 unauthenticated for %s', async (_n, error) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rpc.mockResolvedValue({ data: null, error })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(spy).not.toHaveBeenCalled()
  })

  it('sets Cache-Control private, no-store on every status and no CORS headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const responses = [await GET(request())]
    m.rpc.mockResolvedValue({ data: null, error: { message: 'x' } })
    responses.push(await GET(request()))
    m.getClaims.mockResolvedValue({ data: null, error: null })
    responses.push(await GET(request()))
    for (const r of responses) {
      expect(r.headers.get('Cache-Control')).toBe('private, no-store')
      expect([...r.headers.keys()].some((k) => k.startsWith('access-control-'))).toBe(false)
    }
  })

  it('is force-dynamic', () => {
    expect(dynamic).toBe('force-dynamic')
  })

  it('uses the server client only and ignores query parameters', async () => {
    const a = await (await GET(request())).json()
    const b = await (await GET(request('?id=other-user-id'))).json()
    expect(b).toEqual(a)
    expect(m.adminTouched).not.toHaveBeenCalled()
  })
})

describe('consent to the version before', () => {
  it('is refused, so a waiting student gets the new notice before the exam starts', async () => {
    expect((await GET(request())).status).toBe(200)
    m.rpc.mockClear()

    m.cookies = { [CONSENT_COOKIE]: `v1.0:v1.0:${USER_ID}` }
    const res = await GET(request())

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'consent_required' })
    expect(m.rpc).not.toHaveBeenCalled()
  })
})
