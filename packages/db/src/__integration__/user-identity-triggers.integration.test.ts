import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanupTestData, clearActiveSessions } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

// #2319: full name and date of birth. The database rules for changes of both columns.

const PASSWORD = 'test-pass-123'
const admin = getAdminClient()
const suffix = fixtureSuffix()

type Change = { field: string; old_value: string | null; new_value: string; changed_by: string }

let orgId: string
let studentId: string
let otherId: string
let instructorId: string
let adminId: string
let student: SupabaseClient
let instructor: SupabaseClient
let orgAdmin: SupabaseClient
const userIds: string[] = []

async function mk(role: 'admin' | 'instructor' | 'student', tag: string) {
  const email = `${tag}-identity-${suffix}@test.local`
  const id = await createTestUser({
    admin,
    orgId,
    email,
    password: PASSWORD,
    role,
    fullName: `Start ${tag}`,
  })
  userIds.push(id)
  return { id, client: await getAuthenticatedClient({ email, password: PASSWORD }) }
}

beforeAll(async () => {
  orgId = await createTestOrg({
    admin,
    name: `Identity ${suffix}`,
    slug: `identity-${suffix}`,
  })
  ;({ id: studentId, client: student } = await mk('student', 'student'))
  ;({ id: otherId } = await mk('student', 'other'))
  ;({ id: instructorId, client: instructor } = await mk('instructor', 'instructor'))
  ;({ id: adminId, client: orgAdmin } = await mk('admin', 'admin'))
})

afterAll(async () => {
  await clearActiveSessions({ admin, orgId })
  // PGRST205 = the table is not there; nothing to delete then.
  const { error } = await admin
    .from('user_identity_changes')
    .delete()
    .eq('organization_id', orgId)
    .select('id')
  if (error && error.code !== 'PGRST205') console.error('identity cleanup:', error.message)
  await cleanupTestData({ admin, orgId, userIds })
})

async function row(id: string) {
  const { data, error } = await admin.from('users').select('*').eq('id', id).single()
  expect(error).toBeNull()
  return data as Record<string, unknown>
}

async function changes(userId: string): Promise<Change[]> {
  const { data, error } = await admin
    .from('user_identity_changes')
    .select('field, old_value, new_value, changed_by')
    .eq('user_id', userId)
    .order('field')
  expect(error).toBeNull()
  return (data ?? []) as Change[]
}

/** Service-role write of a known start state. It must write no change row. */
async function seed(id: string, values: Record<string, unknown>) {
  const { error } = await admin.from('users').update(values).eq('id', id)
  expect(error).toBeNull()
}

const update = (client: SupabaseClient, id: string, values: Record<string, unknown>) =>
  client.from('users').update(values).eq('id', id).select('id')

const isoDay = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)

beforeEach(async () => {
  await clearActiveSessions({ admin, orgId })
})

describe('a change of the own name and date of birth', () => {
  it('stores both values and records one change for each with old, new and person', async () => {
    await seed(studentId, { full_name: 'Old Name', date_of_birth: '1990-05-04' })
    const before = await changes(studentId)

    const res = await update(student, studentId, {
      full_name: 'New Name',
      date_of_birth: '1991-06-07',
    })

    expect(res.error).toBeNull()
    expect(res.data).toHaveLength(1)
    const stored = await row(studentId)
    expect(stored.full_name).toBe('New Name')
    expect(stored.date_of_birth).toBe('1991-06-07')
    expect(stored.date_of_birth_confirmed_at).not.toBeNull()
    const added = (await changes(studentId)).slice()
    expect(added).toHaveLength(before.length + 2)
    expect(added).toEqual(
      expect.arrayContaining([
        { field: 'full_name', old_value: 'Old Name', new_value: 'New Name', changed_by: studentId },
        {
          field: 'date_of_birth',
          old_value: '1990-05-04',
          new_value: '1991-06-07',
          changed_by: studentId,
        },
      ]),
    )
  })

  it('records nothing for an equal date but stamps the confirmation', async () => {
    await seed(studentId, { date_of_birth: '1990-05-04', date_of_birth_confirmed_at: null })
    const before = await changes(studentId)

    const res = await update(student, studentId, { date_of_birth: '1990-05-04' })

    expect(res.error).toBeNull()
    expect((await row(studentId)).date_of_birth_confirmed_at).not.toBeNull()
    expect(await changes(studentId)).toHaveLength(before.length)
  })
})

describe('what the client cannot write', () => {
  it('refuses a confirmation stamp written by the client', async () => {
    const permitted = await update(student, studentId, { date_of_birth: '1990-05-04' })
    expect(permitted.error).toBeNull()
    await seed(studentId, { date_of_birth_confirmed_at: null })

    const res = await update(student, studentId, {
      date_of_birth_confirmed_at: new Date().toISOString(),
    })

    expect(res.error?.code).toBe('42501')
    expect((await row(studentId)).date_of_birth_confirmed_at).toBeNull()
  })

  it('refuses to insert, edit or delete a change record', async () => {
    const permitted = await update(student, studentId, { date_of_birth: '1992-02-02' })
    expect(permitted.error).toBeNull()
    const before = await changes(studentId)
    expect(before.length).toBeGreaterThan(0)

    const inserted = await student.from('user_identity_changes').insert({
      organization_id: orgId,
      user_id: studentId,
      changed_by: studentId,
      field: 'full_name',
      new_value: 'Forged',
    })
    const edited = await student
      .from('user_identity_changes')
      .update({ new_value: 'Forged' })
      .eq('user_id', studentId)
    const removed = await student.from('user_identity_changes').delete().eq('user_id', studentId)

    expect([inserted.error?.code, edited.error?.code, removed.error?.code]).toEqual([
      '42501',
      '42501',
      '42501',
    ])
    expect(await changes(studentId)).toEqual(before)
  })

  it.each([
    ['another student', () => student],
    ['an admin by a direct update', () => orgAdmin],
  ])('leaves the row of another person unchanged for %s', async (_who, client) => {
    await seed(otherId, { full_name: 'Untouched', date_of_birth: '1980-01-02' })
    const permitted = await update(student, studentId, { date_of_birth: '1990-05-04' })
    expect(permitted.error).toBeNull()

    const res = await update(client(), otherId, {
      full_name: 'Hijacked',
      date_of_birth: '1981-01-02',
    })

    expect(res.data ?? []).toEqual([])
    const stored = await row(otherId)
    expect(stored.full_name).toBe('Untouched')
    expect(stored.date_of_birth).toBe('1980-01-02')
  })
})

describe('during an own live internal exam', () => {
  it.each([
    ['full_name', 'Exam Name'],
    ['date_of_birth', '1993-03-03'],
  ])('refuses a change of %s', async (column, value) => {
    await seed(studentId, { full_name: 'Before Exam', date_of_birth: '1990-05-04' })
    const { error: examError } = await admin.from('quiz_sessions').insert({
      organization_id: orgId,
      student_id: studentId,
      mode: 'internal_exam',
      config: { question_ids: [randomUUID()], pass_mark: 75 },
      total_questions: 1,
    })
    expect(examError).toBeNull()

    const res = await update(student, studentId, { [column]: value })

    expect(res.error?.message ?? 'no error').toContain('live_exam_in_progress')
    const stored = await row(studentId)
    expect(stored.full_name).toBe('Before Exam')
    expect(stored.date_of_birth).toBe('1990-05-04')
  })
})

describe('during an own live mock exam', () => {
  it('accepts a change of the own name', async () => {
    await seed(studentId, { full_name: 'Before Mock', date_of_birth: '1990-05-04' })
    const { error: examError } = await admin.from('quiz_sessions').insert({
      organization_id: orgId,
      student_id: studentId,
      mode: 'mock_exam',
      config: { question_ids: [randomUUID()], pass_mark: 75 },
      total_questions: 1,
    })
    expect(examError).toBeNull()

    const res = await update(student, studentId, { full_name: 'During Mock' })

    expect(res.error).toBeNull()
    expect((await row(studentId)).full_name).toBe('During Mock')
  })
})

describe('values the database refuses from a signed-in person', () => {
  it.each([
    ['a date after today', { date_of_birth: isoDay(1) }, 'invalid_input'],
    ['a date before 1900', { date_of_birth: '1899-12-31' }, '23514'],
    ['an empty date over a stored one', { date_of_birth: null }, 'invalid_input'],
    ['an empty name', { full_name: '' }, 'invalid_input'],
    ['a blank name', { full_name: '   ' }, 'invalid_input'],
    ['no name', { full_name: null }, 'invalid_input'],
    ['a name of 201 characters', { full_name: 'a'.repeat(201) }, 'invalid_input'],
  ])('refuses %s', async (_what, values, expected) => {
    await seed(studentId, { full_name: 'Kept Name', date_of_birth: '1990-05-04' })
    const permitted = await update(student, studentId, { date_of_birth: '1990-05-05' })
    expect(permitted.error).toBeNull()

    const res = await update(student, studentId, values)

    expect(`${res.error?.code} ${res.error?.message}`).toContain(expected)
    const stored = await row(studentId)
    expect(stored.full_name).toBe('Kept Name')
    expect(stored.date_of_birth).toBe('1990-05-05')
  })

  it.each([
    ['1900-01-01', '1900-01-01'],
    ['today', isoDay(0)],
  ])('accepts the limit date %s', async (_label, date) => {
    const res = await update(student, studentId, { date_of_birth: date })

    expect(res.error).toBeNull()
    expect((await row(studentId)).date_of_birth).toBe(date)
  })

  it('accepts a change of only the date for a person with an empty name', async () => {
    await seed(studentId, { full_name: '' })

    const res = await update(student, studentId, { date_of_birth: '1994-04-04' })

    expect(res.error).toBeNull()
    expect((await row(studentId)).date_of_birth).toBe('1994-04-04')
  })
})

describe('a change by the service role', () => {
  it('works, keeps the stamp and records no change, also for an empty name', async () => {
    const own = await update(student, studentId, { date_of_birth: '1990-05-04' })
    expect(own.error).toBeNull()
    const stamp = (await row(studentId)).date_of_birth_confirmed_at
    expect(stamp).not.toBeNull()
    const before = await changes(studentId)
    expect(before.length).toBeGreaterThan(0)

    await seed(studentId, { full_name: 'Service Name', date_of_birth: '1977-07-07' })
    await seed(studentId, { full_name: null })

    const stored = await row(studentId)
    expect(stored.full_name).toBeNull()
    expect(stored.date_of_birth).toBe('1977-07-07')
    expect(stored.date_of_birth_confirmed_at).toBe(stamp)
    expect(await changes(studentId)).toEqual(before)
  })
})

describe('a date of birth for a role other than student', () => {
  it.each([
    ['instructor', () => instructor, () => instructorId],
    ['admin', () => orgAdmin, () => adminId],
  ])('refuses an %s who sets it on the own row', async (_role, client, id) => {
    const permitted = await update(client(), id(), { full_name: 'Staff Renamed' })
    expect(permitted.error).toBeNull()
    const studentDate = await update(student, studentId, { date_of_birth: '1990-05-04' })
    expect(studentDate.error).toBeNull()

    const res = await update(client(), id(), { date_of_birth: '1970-01-01' })

    expect(res.error?.message ?? 'no error').toContain('invalid_input')
    expect((await row(id())).date_of_birth).toBeNull()
  })

  it('refuses an admin who sets it on an instructor through the staff function', async () => {
    const permitted = await orgAdmin.rpc('set_user_identity', {
      p_user_id: studentId,
      p_full_name: 'Set By Admin',
      p_date_of_birth: '1990-05-04',
    })
    expect(permitted.error).toBeNull()

    const res = await orgAdmin.rpc('set_user_identity', {
      p_user_id: instructorId,
      p_full_name: 'Instructor Name',
      p_date_of_birth: '1970-01-01',
    })

    expect(res.error?.message ?? 'no error').toContain('invalid_input')
    expect((await row(instructorId)).date_of_birth).toBeNull()
  })
})
