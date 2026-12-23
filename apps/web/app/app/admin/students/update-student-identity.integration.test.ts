// #2319: staff change name and date of birth; the history names them and the student confirms again.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { updateStudent } from './actions/update-student'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const adminEmail = `int-updid-admin-${suffix}@test.local`
const CONFIRMED_AT = '2026-01-01T00:00:00+00:00'

let orgId: string
let adminId: string
let changedId: string
let renamedId: string
let keptId: string

async function createConfirmedStudent(tag: string, fullName = 'Old Name') {
  const id = await createTestUser({
    admin,
    orgId,
    email: `int-updid-${tag}-${suffix}@test.local`,
    password,
    role: 'student',
    fullName,
  })
  const { error } = await admin
    .from('users')
    .update({ date_of_birth: '1990-05-04', date_of_birth_confirmed_at: CONFIRMED_AT })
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

async function history(id: string) {
  const { data, error } = await admin
    .from('user_identity_changes')
    .select('field, new_value, changed_by')
    .eq('user_id', id)
    .order('field')
  expect(error).toBeNull()
  return data
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `updid ${suffix}`, slug: `updid-${suffix}` })
  adminId = await createTestUser({ admin, orgId, email: adminEmail, password, role: 'admin' })
  changedId = await createConfirmedStudent('changed')
  renamedId = await createConfirmedStudent('renamed')
  keptId = await createConfirmedStudent('kept', 'Name Of The Row')
})

afterAll(async () => {
  await cleanupTestData({ admin, orgId, userIds: [adminId, changedId, renamedId, keptId] })
})

describe('staff editing the name and date of birth of a student', () => {
  it('records the admin as the author and asks the student to confirm a new date', async () => {
    await signInAs(adminEmail, password)

    const result = await updateStudent({
      id: changedId,
      full_name: 'New Name',
      role: 'student',
      date_of_birth: '1991-06-07',
    })

    expect(result).toEqual({ success: true })
    expect(await stored(changedId)).toEqual({
      full_name: 'New Name',
      date_of_birth: '1991-06-07',
      date_of_birth_confirmed_at: null,
    })
    expect(await history(changedId)).toEqual([
      { field: 'date_of_birth', new_value: '1991-06-07', changed_by: adminId },
      { field: 'full_name', new_value: 'New Name', changed_by: adminId },
    ])
  })

  it('keeps the stored name when an edit of the role has no name', async () => {
    await signInAs(adminEmail, password)

    const result = await updateStudent({ id: keptId, role: 'instructor' })

    expect(result).toEqual({ success: true })
    const { data, error } = await admin
      .from('users')
      .select('full_name, role')
      .eq('id', keptId)
      .single()
    expect(error).toBeNull()
    expect(data).toEqual({ full_name: 'Name Of The Row', role: 'instructor' })
    expect(await history(keptId)).toEqual([])
  })

  it('keeps the confirmation when only the name changes', async () => {
    await signInAs(adminEmail, password)

    const result = await updateStudent({ id: renamedId, full_name: 'Renamed', role: 'student' })

    expect(result).toEqual({ success: true })
    expect(await stored(renamedId)).toEqual({
      full_name: 'Renamed',
      date_of_birth: '1990-05-04',
      date_of_birth_confirmed_at: CONFIRMED_AT,
    })
    expect(await history(renamedId)).toEqual([
      { field: 'full_name', new_value: 'Renamed', changed_by: adminId },
    ])
  })
})
