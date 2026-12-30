// #2319: a save of the name alone leaves the date of birth and its confirmation as they are.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { updateOwnIdentity } from './actions'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const confirmedEmail = `int-idsave-confirmed-${suffix}@test.local`
const openEmail = `int-idsave-open-${suffix}@test.local`
const renamedEmail = `int-idsave-renamed-${suffix}@test.local`

let orgId: string
let confirmedId: string
let openId: string
let renamedId: string

async function createStudent(email: string, confirmedAt: string | null) {
  const id = await createTestUser({ admin, orgId, email, password, role: 'student' })
  const { error } = await admin
    .from('users')
    .update({ date_of_birth: '1990-05-04', date_of_birth_confirmed_at: confirmedAt })
    .eq('id', id)
  expect(error).toBeNull()
  return id
}

async function stored(id: string) {
  const { data, error } = await admin
    .from('users')
    .select('full_name, date_of_birth, date_of_birth_confirmed_at')
    .eq('id', id)
    .single()
  expect(error).toBeNull()
  return data
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `idsave ${suffix}`, slug: `idsave-${suffix}` })
  confirmedId = await createStudent(confirmedEmail, '2026-01-01T00:00:00.000Z')
  openId = await createStudent(openEmail, null)
  renamedId = await createStudent(renamedEmail, '2026-01-01T00:00:00.000Z')
})

afterAll(async () => {
  await cleanupTestData({ admin, orgId, userIds: [confirmedId, openId, renamedId] })
})

describe('own name saved without a date of birth', () => {
  it('keeps the date and its confirmation and records only the name change', async () => {
    const before = await stored(confirmedId)
    await signInAs(confirmedEmail, password)

    const result = await updateOwnIdentity({ fullName: 'Name Only' })

    expect(result).toEqual({ success: true, savedAt: expect.any(Number) })
    expect(await stored(confirmedId)).toEqual({ ...before, full_name: 'Name Only' })
    const changes = await admin
      .from('user_identity_changes')
      .select('field')
      .eq('user_id', confirmedId)
    expect(changes.data).toEqual([{ field: 'full_name' }])
  })

  it('leaves a date that was never confirmed unconfirmed', async () => {
    await signInAs(openEmail, password)

    const result = await updateOwnIdentity({ fullName: 'Still Open' })

    expect(result).toEqual({ success: true, savedAt: expect.any(Number) })
    expect(await stored(openId)).toEqual({
      full_name: 'Still Open',
      date_of_birth: '1990-05-04',
      date_of_birth_confirmed_at: null,
    })
  })
})

describe('own date of birth saved without a name', () => {
  it('keeps the name that staff changed meanwhile and records only the date change', async () => {
    await signInAs(renamedEmail, password)
    const renamed = await admin
      .from('users')
      .update({ full_name: 'Staff Corrected' })
      .eq('id', renamedId)
    expect(renamed.error).toBeNull()

    const result = await updateOwnIdentity({ dateOfBirth: '1991-06-07' })

    expect(result).toEqual({ success: true, savedAt: expect.any(Number) })
    expect(await stored(renamedId)).toMatchObject({
      full_name: 'Staff Corrected',
      date_of_birth: '1991-06-07',
    })
    const changes = await admin
      .from('user_identity_changes')
      .select('field')
      .eq('user_id', renamedId)
    expect(changes.error).toBeNull()
    expect(changes.data).toEqual([{ field: 'date_of_birth' }])
  })
})
