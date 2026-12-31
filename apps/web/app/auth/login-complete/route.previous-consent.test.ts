import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import { GET } from './route'

// The consent check and the cookie function are real; only the database is faked.
const db = vi.hoisted(() => ({ accepted: [] as { tos: string; privacy: string }[] }))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-1' } } }),
      getClaims: async () => ({
        data: {
          claims: { sub: 'user-1', role: 'authenticated', amr: [{ method: 'password' }] },
        },
        error: null,
      }),
    },
    rpc: async (fn: string, args?: { p_tos_version: string; p_privacy_version: string }) => {
      if (fn !== 'check_consent_status') return { data: null, error: null }
      return {
        data: [
          {
            has_tos: db.accepted.some((pair) => pair.tos === args?.p_tos_version),
            has_privacy: db.accepted.some((pair) => pair.privacy === args?.p_privacy_version),
          },
        ],
        error: null,
      }
    },
  }),
}))

async function signIn() {
  const response = await GET(
    new NextRequest('http://localhost:3000/auth/login-complete?next=%2Fapp%2Fquiz'),
  )
  return {
    path: new URL(response.headers.get('location') ?? '').pathname,
    cookie: response.cookies.get(CONSENT_COOKIE)?.value,
  }
}

describe('sign-in and the consent in the database', () => {
  beforeEach(() => {
    db.accepted = []
  })

  it('goes on to the requested page with the cookie of the version before', async () => {
    db.accepted = [{ tos: 'v1.0', privacy: 'v1.0' }]

    expect(await signIn()).toEqual({ path: '/app/quiz', cookie: 'v1.0:v1.0:user-1' })
  })

  it('shows the notice to a user who accepted neither pair', async () => {
    expect(await signIn()).toEqual({ path: '/consent', cookie: undefined })
  })

  it('writes the current cookie for a user who accepted the current pair', async () => {
    db.accepted = [{ tos: 'v1.0', privacy: 'v1.1' }]

    expect(await signIn()).toEqual({ path: '/app/quiz', cookie: 'v1.0:v1.1:user-1' })
  })

  it('writes the current cookie for a user who accepted the version before and the current one', async () => {
    db.accepted = [
      { tos: 'v1.0', privacy: 'v1.0' },
      { tos: 'v1.0', privacy: 'v1.1' },
    ]

    expect(await signIn()).toEqual({ path: '/app/quiz', cookie: 'v1.0:v1.1:user-1' })
  })
})
