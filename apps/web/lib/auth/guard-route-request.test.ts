// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { describe, expect, it, vi } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import { guardRouteRequest, isUnauthenticatedError } from './guard-route-request'

const USER_ID = '11111111-1111-4111-8111-111111111111'

function supabaseFor(sub: string | null) {
  return {
    auth: {
      getClaims: vi.fn().mockResolvedValue(
        sub === null
          ? { data: null, error: null }
          : {
              data: { claims: { sub, email: 'a@b.c', role: 'authenticated' } },
              error: null,
            },
      ),
    },
  } as never
}

function jar(values: Record<string, string>) {
  return {
    get: (name: string) => (name in values ? { value: values[name] as string } : undefined),
  }
}

const GOOD = { [CONSENT_COOKIE]: buildConsentCookieValue(USER_ID) }

async function denied(res: Awaited<ReturnType<typeof guardRouteRequest>>) {
  if (res.ok) throw new Error('expected denial')
  return {
    status: res.response.status,
    body: await res.response.json(),
    headers: res.response.headers,
  }
}

describe('guardRouteRequest', () => {
  it('returns 401 unauthenticated with Cache-Control private, no-store when there is no session', async () => {
    const res = await denied(await guardRouteRequest(supabaseFor(null), jar(GOOD)))
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'unauthenticated' })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('returns 403 recovery_pending when __recovery_pending is 1', async () => {
    const res = await denied(
      await guardRouteRequest(supabaseFor(USER_ID), jar({ ...GOOD, __recovery_pending: '1' })),
    )
    expect(res.status).toBe(403)
    expect(res.body).toEqual({ error: 'recovery_pending' })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it.each([
    ['missing', {}],
    ['stale', { [CONSENT_COOKIE]: 'v0.1:v0.1:' + USER_ID }],
    [
      'other-user',
      { [CONSENT_COOKIE]: buildConsentCookieValue('22222222-2222-4222-8222-222222222222') },
    ],
  ])('returns 403 consent_required for a %s consent cookie', async (_n, cookies) => {
    const res = await denied(await guardRouteRequest(supabaseFor(USER_ID), jar(cookies)))
    expect(res.status).toBe(403)
    expect(res.body).toEqual({ error: 'consent_required' })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('answers 401 before any 403 when unauthenticated with a recovery cookie and no consent', async () => {
    const res = await denied(
      await guardRouteRequest(supabaseFor(null), jar({ __recovery_pending: '1' })),
    )
    expect(res.status).toBe(401)
  })

  it('answers recovery_pending before consent_required', async () => {
    const res = await denied(
      await guardRouteRequest(supabaseFor(USER_ID), jar({ __recovery_pending: '1' })),
    )
    expect(res.body).toEqual({ error: 'recovery_pending' })
  })

  it('returns ok with the session user for a valid session and consent cookie', async () => {
    const res = await guardRouteRequest(supabaseFor(USER_ID), jar(GOOD))
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.user.id).toBe(USER_ID)
  })
})

describe('guardRouteRequest with the consent to the version before', () => {
  const PREVIOUS = { [CONSENT_COOKIE]: `v1.0:v1.0:${USER_ID}` }
  const guard = guardRouteRequest as (
    supabase: Parameters<typeof guardRouteRequest>[0],
    cookies: Parameters<typeof guardRouteRequest>[1],
    options?: { acceptPreviousConsent?: boolean },
  ) => ReturnType<typeof guardRouteRequest>
  const accept = { acceptPreviousConsent: true }

  it('passes a route that accepts it', async () => {
    const res = await guard(supabaseFor(USER_ID), jar(PREVIOUS), accept)
    expect(res.ok).toBe(true)
  })

  it('refuses it on a route that does not ask for it', async () => {
    const res = await denied(await guard(supabaseFor(USER_ID), jar(PREVIOUS)))
    expect(res.status).toBe(403)
    expect(res.body).toEqual({ error: 'consent_required' })
  })

  it.each([
    ['unknown', `v0.9:v0.9:${USER_ID}`],
    ['mixed', `v1.1:v1.0:${USER_ID}`],
    ['other-user', 'v1.0:v1.0:22222222-2222-4222-8222-222222222222'],
  ])('refuses a %s value on a route that accepts the version before', async (_n, value) => {
    expect((await guard(supabaseFor(USER_ID), jar(PREVIOUS), accept)).ok).toBe(true)

    const res = await denied(
      await guard(supabaseFor(USER_ID), jar({ [CONSENT_COOKIE]: value }), accept),
    )
    expect(res.status).toBe(403)
  })
})

describe('isUnauthenticatedError', () => {
  it.each([
    [{ message: 'not_authenticated' }],
    [{ message: 'x', code: 'PGRST301' }],
    [{ message: 'x', code: 'PGRST303' }],
  ])('is true for %o', (error) => {
    expect(isUnauthenticatedError(error)).toBe(true)
  })

  it.each([
    [{ message: 'boom' }],
    [{ message: 'boom', code: '42501' }],
    [{ message: 'Not_Authenticated' }],
  ])('is false for %o', (error) => {
    expect(isUnauthenticatedError(error)).toBe(false)
  })
})
