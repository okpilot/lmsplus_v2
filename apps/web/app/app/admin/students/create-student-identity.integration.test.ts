// #2319: a new student needs a date of birth; an instructor must not have one.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { createStudent } from './actions/create-student'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const adminEmail = `int-dob-admin-${suffix}@test.local`

let orgId: string
let adminId: string

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `dob ${suffix}`, slug: `dob-${suffix}` })
  adminId = await createTestUser({
    admin,
    orgId,
    email: adminEmail,
    password,
    role: 'admin',
  })
})

afterAll(async () => {
  const { data, error } = await admin.from('users').select('id').eq('organization_id', orgId)
  if (error) console.error('created users lookup:', error.message)
  const userIds = [...new Set([adminId, ...(data ?? []).map((r) => r.id as string)])]
  await cleanupTestData({ admin, orgId, userIds })
})

const input = (tag: string, extra: Record<string, unknown>) => ({
  email: `int-dob-${tag}-${suffix}@test.local`,
  full_name: `Dob ${tag}`,
  role: 'student',
  course_ids: [],
  ...extra,
})

async function storedUser(email: string) {
  const { data, error } = await admin.from('users').select('*').eq('email', email).maybeSingle()
  expect(error).toBeNull()
  return data as Record<string, unknown> | null
}

describe('creating a user with a date of birth', () => {
  it('stores the date of a new student as not confirmed', async () => {
    await signInAs(adminEmail, password)
    const data = input('stored', { date_of_birth: '1990-05-04' })

    const result = await createStudent(data)

    expect(result.success).toBe(true)
    const stored = await storedUser(data.email)
    expect(stored?.date_of_birth).toBe('1990-05-04')
    expect(stored?.date_of_birth_confirmed_at).toBeNull()
  })

  it.each([
    ['a student without a date', 'nodate', {}, { date_of_birth: '1990-05-04' }],
    [
      'an instructor with a date',
      'instr',
      { role: 'instructor', date_of_birth: '1990-05-04' },
      { role: 'instructor' },
    ],
  ])('refuses %s and creates no user', async (_label, tag, extra, allowed) => {
    await signInAs(adminEmail, password)
    const permitted = await createStudent(input(`${tag}-ok`, allowed))
    expect(permitted.success).toBe(true)
    const data = input(tag, extra)

    const result = await createStudent(data)

    expect(result.success).toBe(false)
    expect(await storedUser(data.email)).toBeNull()
  })
})
