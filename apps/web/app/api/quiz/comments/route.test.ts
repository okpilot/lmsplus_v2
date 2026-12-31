import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const QUESTION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const NO_STORE = 'private, no-store'

const m = vi.hoisted(() => ({
  getClaims: vi.fn(),
  fetchQuestionComments: vi.fn(),
  cookies: {} as Record<string, string>,
  adminTouched: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getClaims: m.getClaims },
    marker: 'user-client',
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
vi.mock('@/app/app/quiz/actions/comment-queries', () => ({
  fetchQuestionComments: (...args: unknown[]) => m.fetchQuestionComments(...args),
}))

import { dynamic, GET } from './route'

const ROW = {
  id: 'c-1',
  question_id: QUESTION,
  user_id: USER_ID,
  body: 'Nice question',
  created_at: '2026-11-20T09:41:07Z',
  users: { full_name: 'Alice', role: 'student' },
}

const request = (qs = `?questionId=${QUESTION}`) =>
  new Request(`http://localhost/api/quiz/comments${qs}`) as never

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
  m.fetchQuestionComments.mockResolvedValue({ data: [ROW], error: null })
})

describe('GET /api/quiz/comments', () => {
  it('is force-dynamic', () => {
    expect(dynamic).toBe('force-dynamic')
  })

  it('returns 401 unauthenticated with no session, before any read', async () => {
    m.getClaims.mockResolvedValue({ data: null, error: null })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.fetchQuestionComments).not.toHaveBeenCalled()
  })

  it('returns 403 consent_required for a missing consent cookie, before any read', async () => {
    delete m.cookies[CONSENT_COOKIE]
    const res = await GET(request())
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'consent_required' })
    expect(m.fetchQuestionComments).not.toHaveBeenCalled()
  })

  it.each([
    ['no query', ''],
    ['non-uuid questionId', '?questionId=nope'],
    ['extra key', `?questionId=${QUESTION}&x=1`],
    ['repeated questionId', `?questionId=${QUESTION}&questionId=${QUESTION}`],
  ])('returns 400 invalid_input for %s without reading', async (_n, qs) => {
    const res = await GET(request(qs))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_input' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(m.fetchQuestionComments).not.toHaveBeenCalled()
  })

  it('reads the comments of the question with the signed-in user client, not the admin client', async () => {
    await GET(request())
    expect(m.fetchQuestionComments).toHaveBeenCalledTimes(1)
    expect(m.fetchQuestionComments).toHaveBeenCalledWith(
      expect.objectContaining({ marker: 'user-client' }),
      QUESTION,
    )
    expect(m.adminTouched).not.toHaveBeenCalled()
  })

  it('returns 200 with the comments and no-store headers', async () => {
    const res = await GET(request())
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(await res.json()).toEqual({ comments: [ROW] })
  })

  it('returns 200 with an empty list for a question without comments', async () => {
    m.fetchQuestionComments.mockResolvedValue({ data: [], error: null })
    const res = await GET(request())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ comments: [] })
  })

  it('logs and returns 500 server_error when the read fails', async () => {
    m.fetchQuestionComments.mockResolvedValue({ data: [], error: { message: 'boom' } })
    const res = await GET(request())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(console.error).toHaveBeenCalledWith(expect.any(String), 'boom')
  })
  it('returns 401 unauthenticated without logging when the read fails with an expired-token code', async () => {
    m.fetchQuestionComments.mockResolvedValue({
      data: [],
      error: { message: 'JWT expired', code: 'PGRST303' },
    })
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
    expect(console.error).not.toHaveBeenCalled()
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
