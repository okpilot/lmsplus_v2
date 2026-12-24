// #2319: who has to confirm name and date of birth, against the real local database.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { readIdentityStep } from './identity-step'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const openEmail = `int-idstep-open-${suffix}@test.local`
const doneEmail = `int-idstep-done-${suffix}@test.local`

let orgId: string
let openId: string
let doneId: string

const createStudent = (email: string) =>
  createTestUser({
    admin,
    orgId,
    email,
    password,
    role: 'student',
    fullName: 'Stored Name',
  })

async function setConfirmation(id: string, confirmedAt: string | null) {
  const { data, error } = await admin
    .from('users')
    .update({ date_of_birth: '1990-05-04', date_of_birth_confirmed_at: confirmedAt })
    .eq('id', id)
    .select('id')
  if (error || data.length !== 1) throw new Error(`identity seed: ${error?.message ?? 'no row'}`)
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `idstep ${suffix}`, slug: `idstep-${suffix}` })
  openId = await createStudent(openEmail)
  doneId = await createStudent(doneEmail)
  await setConfirmation(openId, null)
  await setConfirmation(doneId, '2026-01-02T00:00:00Z')
}, 60_000)

afterAll(async () => {
  await cleanupTestData({ admin, orgId, userIds: [openId, doneId] })
})

describe('the identity step of the signed-in person', () => {
  it('is asked of a student whose date of birth is not confirmed', async () => {
    await signInAs(openEmail, password)

    await expect(readIdentityStep()).resolves.toBe('step')
  })

  it('is not asked of a student who confirmed it', async () => {
    await signInAs(doneEmail, password)

    await expect(readIdentityStep()).resolves.toBe('done')
  })

  it('fails for a visitor who is not signed in', async () => {
    await expect(readIdentityStep()).rejects.toThrow(/permission denied/)
  })
})
