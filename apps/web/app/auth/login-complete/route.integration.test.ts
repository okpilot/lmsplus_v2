// App-layer integration tier: sign-in of a user who accepted only the version before.
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { GET } from './route'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = `int-lc-${suffix}@test.local`

let orgId = ''
let userId = ''

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `int-lc ${suffix}`, slug: `int-lc-${suffix}` })
  userId = await createTestUser({ admin, orgId, email, password, role: 'student' })
  const { error } = await admin.from('user_consents').insert(
    ['terms_of_service', 'privacy_policy'].map((document_type) => ({
      user_id: userId,
      document_type,
      document_version: 'v1.0',
      accepted: true,
    })),
  )
  if (error) throw new Error(`consent seed: ${error.message}`)
}, 60_000)

afterAll(async () => {
  const { error } = await admin.from('user_consents').delete().eq('user_id', userId).select('id')
  if (error) console.error('consent cleanup:', error.message)
  await cleanupTestData({ admin, orgId, userIds: [userId] })
})

describe('GET /auth/login-complete (app-layer integration)', () => {
  it('goes on to the requested page with the cookie of the version before', async () => {
    await signInAs(email, password)

    const response = await GET(
      new NextRequest('http://localhost:3000/auth/login-complete?next=%2Fapp%2Fquiz'),
    )

    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/app/quiz')
    expect(response.cookies.get(CONSENT_COOKIE)?.value).toBe(`v1.0:v1.0:${userId}`)
  })
})
