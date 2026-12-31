import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { GET } from './route'

// Three releases: only the current pair and the one before it count at sign-in.
const db = vi.hoisted(() => ({ accepted: '' }))

vi.mock('@/lib/consent/versions', () => ({
  CONSENT_VERSION_PAIRS: [
    { tos: 'tos-0', privacy: 'privacy-0' },
    { tos: 'tos-1', privacy: 'privacy-1' },
    { tos: 'tos-2', privacy: 'privacy-2' },
  ],
  CURRENT_TOS_VERSION: 'tos-2',
  CURRENT_PRIVACY_VERSION: 'privacy-2',
  CONSENT_COOKIE: '__consent_u',
}))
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
      const accepted = `${args?.p_tos_version}:${args?.p_privacy_version}` === db.accepted
      return { data: [{ has_tos: accepted, has_privacy: accepted }], error: null }
    },
  }),
}))

async function signInPath(accepted: string) {
  db.accepted = accepted
  const response = await GET(new NextRequest('http://localhost:3000/auth/login-complete'))
  return new URL(response.headers.get('location') ?? '').pathname
}

describe('sign-in after two releases of the documents', () => {
  it('shows the notice to a user who accepted only the pair two releases back', async () => {
    expect(await signInPath('tos-1:privacy-1')).toBe('/app/dashboard')

    expect(await signInPath('tos-0:privacy-0')).toBe('/consent')
  })
})
