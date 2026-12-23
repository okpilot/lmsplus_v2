// #2319: both data exports hold the date of birth and the change history.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { exportStudentData } from '@/app/app/admin/students/actions/export-student-data'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  getAuthenticatedClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { exportMyData } from './gdpr-actions'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const adminEmail = `int-exp-admin-${suffix}@test.local`
const studentEmail = `int-exp-student-${suffix}@test.local`

let orgId: string
let adminId: string
let studentId: string

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `exp ${suffix}`, slug: `exp-${suffix}` })
  adminId = await createTestUser({ admin, orgId, email: adminEmail, password, role: 'admin' })
  studentId = await createTestUser({
    admin,
    orgId,
    email: studentEmail,
    password,
    role: 'student',
    fullName: 'Export Student',
  })
})

afterAll(async () => {
  await cleanupTestData({ admin, orgId, userIds: [adminId, studentId] })
})

/** A change by the admin, then one by the student. */
async function makeChanges() {
  // A wrong entry that was taken out of the history.
  const wrong = await admin.from('user_identity_changes').insert({
    organization_id: orgId,
    user_id: studentId,
    changed_by: adminId,
    field: 'full_name',
    old_value: 'Export Student',
    new_value: 'Wrong Entry',
    deleted_at: new Date().toISOString(),
    deleted_by: adminId,
  })
  expect(wrong.error).toBeNull()
  const staff = await getAuthenticatedClient({ email: adminEmail, password })
  const byStaff = await staff.rpc('set_user_identity', {
    p_user_id: studentId,
    p_full_name: 'Named By Admin',
    p_date_of_birth: '1988-08-08',
  })
  expect(byStaff.error).toBeNull()
  const own = await getAuthenticatedClient({ email: studentEmail, password })
  const bySelf = await own.from('users').update({ date_of_birth: '1989-09-09' }).eq('id', studentId)
  expect(bySelf.error).toBeNull()
}

describe('data export of name and date of birth', () => {
  it.each([
    ['the student', studentEmail, () => exportMyData()],
    ['an admin', adminEmail, () => exportStudentData({ userId: studentId })],
  ])('holds the date and the changes when %s exports', async (_who, email, run) => {
    await makeChanges()
    await signInAs(email, password)

    const result = await run()

    expect(result.success).toBe(true)
    const data = (result as { data?: unknown }).data as {
      user: Record<string, unknown>
      identity_changes?: unknown[]
    }
    expect(data.user.date_of_birth).toBe('1989-09-09')
    expect(data.user.date_of_birth_confirmed_at).toEqual(expect.any(String))
    expect(data.identity_changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'full_name', new_value: 'Named By Admin' }),
        expect.objectContaining({ field: 'date_of_birth', new_value: '1988-08-08' }),
        expect.objectContaining({
          field: 'date_of_birth',
          old_value: '1988-08-08',
          new_value: '1989-09-09',
        }),
      ]),
    )
    expect(data.identity_changes).not.toContainEqual(
      expect.objectContaining({ new_value: 'Wrong Entry' }),
    )
  })
})
