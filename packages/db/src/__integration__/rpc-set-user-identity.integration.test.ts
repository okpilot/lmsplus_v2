import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson, signInAgain } from './as-person'
import { cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

// #2319: set_user_identity, the staff write of name and date of birth.

const PASSWORD = 'test-pass-123'
const admin = getAdminClient()
const suffix = fixtureSuffix()

let orgId: string
let otherOrgId: string
let targetId: string
let adminId: string
const clients: Record<string, SupabaseClient> = {}
const userIds: string[] = []
const otherUserIds: string[] = []

async function mk(
  org: string,
  role: 'admin' | 'instructor' | 'student',
  tag: string,
  ids: string[],
) {
  const email = `${tag}-setid-${suffix}@test.local`
  const id = await createTestUser({ admin, orgId: org, email, password: PASSWORD, role })
  ids.push(id)
  clients[tag] = await getAuthenticatedClient({ email, password: PASSWORD })
  return id
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `SetId ${suffix}`, slug: `setid-${suffix}` })
  otherOrgId = await createTestOrg({
    admin,
    name: `SetId other ${suffix}`,
    slug: `setid-other-${suffix}`,
  })
  adminId = await mk(orgId, 'admin', 'admin', userIds)
  targetId = await mk(orgId, 'student', 'target', userIds)
  await mk(orgId, 'instructor', 'instructor', userIds)
  await mk(orgId, 'student', 'student', userIds)
  const goneId = await mk(orgId, 'admin', 'deactivated', userIds)
  const { error } = await admin
    .from('users')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', goneId)
  if (error) throw new Error(`deactivate: ${error.message}`)
  clients.deactivated = asPerson(goneId) as unknown as SupabaseClient
  await mk(otherOrgId, 'admin', 'foreign', otherUserIds)
  clients.visitor = getAnonClient()
})

afterAll(async () => {
  for (const org of [orgId, otherOrgId]) {
    // PGRST205 = the table is not there; nothing to delete then.
    const { error } = await admin
      .from('user_identity_changes')
      .delete()
      .eq('organization_id', org)
      .select('id')
    if (error && error.code !== 'PGRST205') console.error('identity cleanup:', error.message)
  }
  await cleanupTestData({ admin, orgId, userIds })
  await cleanupTestData({ admin, orgId: otherOrgId, userIds: otherUserIds })
})

const call = (who: string, name: string, date: string | null) =>
  (clients[who] as SupabaseClient).rpc('set_user_identity', {
    p_user_id: targetId,
    p_full_name: name,
    p_date_of_birth: date,
  })

async function target() {
  const { data, error } = await admin.from('users').select('*').eq('id', targetId).single()
  expect(error).toBeNull()
  return data as Record<string, unknown>
}

describe('set_user_identity', () => {
  it('lets an admin of the organisation set both, records it and clears the confirmation', async () => {
    const own = await (clients.target as SupabaseClient)
      .from('users')
      .update({ date_of_birth: '1990-05-04' })
      .eq('id', targetId)
    expect(own.error).toBeNull()
    expect((await target()).date_of_birth_confirmed_at).not.toBeNull()

    const res = await call('admin', 'Staff Set Name', '1988-08-08')

    expect(res.error).toBeNull()
    const stored = await target()
    expect(stored.full_name).toBe('Staff Set Name')
    expect(stored.date_of_birth).toBe('1988-08-08')
    expect(stored.date_of_birth_confirmed_at).toBeNull()
    const { data, error } = await admin
      .from('user_identity_changes')
      .select('field, old_value, new_value')
      .eq('user_id', targetId)
      .eq('changed_by', adminId)
    expect(error).toBeNull()
    expect(data).toContainEqual({
      field: 'date_of_birth',
      old_value: '1990-05-04',
      new_value: '1988-08-08',
    })
  })

  it('does not write a deactivated person', async () => {
    const permitted = await call('admin', 'Before Deactivation', '1986-06-06')
    expect(permitted.error).toBeNull()
    const off = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', targetId)
    expect(off.error).toBeNull()

    const res = await call('admin', 'After Deactivation', '1999-09-09')
    const stored = await target()
    const on = await admin.from('users').update({ deleted_at: null }).eq('id', targetId)

    expect(on.error).toBeNull()
    await signInAgain(clients.target as SupabaseClient, PASSWORD)
    expect(res.error?.message ?? 'no error').toMatch(/user_not_found/)
    expect(stored.full_name).toBe('Before Deactivation')
    expect(stored.date_of_birth).toBe('1986-06-06')
  })

  it('keeps the stored date when the call has no date', async () => {
    const first = await call('admin', 'With Date', '1985-05-05')
    expect(first.error).toBeNull()

    const res = await call('admin', 'Name Only', null)

    expect(res.error).toBeNull()
    const stored = await target()
    expect(stored.full_name).toBe('Name Only')
    expect(stored.date_of_birth).toBe('1985-05-05')
  })

  it.each([
    ['an admin of another organisation', 'foreign', /user_not_found/],
    ['an instructor', 'instructor', /not_admin/],
    ['a student', 'student', /not_admin/],
    ['a visitor', 'visitor', /permission denied/],
    ['a deactivated admin', 'deactivated', /not_admin|admin_not_found/],
  ])('refuses %s', async (_who, key, reason) => {
    const permitted = await call('admin', 'Permitted Name', '1986-06-06')
    expect(permitted.error).toBeNull()

    const res = await call(key, 'Intruder', '1999-09-09')

    expect(res.error?.message ?? 'no error').toMatch(reason)
    const stored = await target()
    expect(stored.full_name).toBe('Permitted Name')
    expect(stored.date_of_birth).toBe('1986-06-06')
  })
})

// An edit that does not change the name sends none.
describe('set_user_identity without a name', () => {
  const callWithoutName = (who: string, date: string | null, userId = targetId) =>
    (clients[who] as SupabaseClient).rpc('set_user_identity', {
      p_user_id: userId,
      p_date_of_birth: date,
    })

  async function historyRows() {
    const { data, error } = await admin
      .from('user_identity_changes')
      .select('id, field, new_value')
      .eq('user_id', targetId)
    expect(error).toBeNull()
    return data ?? []
  }

  const rowsSince = async (before: { id: string }[]) => {
    const known = new Set(before.map((row) => row.id))
    return (await historyRows())
      .filter((row) => !known.has(row.id))
      .map(({ field, new_value }) => ({ field, new_value }))
  }

  it('keeps the name that the person corrected and records only a new date', async () => {
    const start = await historyRows()
    const own = await (clients.target as SupabaseClient)
      .from('users')
      .update({ full_name: `Own Correction ${suffix}` })
      .eq('id', targetId)
    expect(own.error).toBeNull()
    expect(await rowsSince(start)).toEqual([
      { field: 'full_name', new_value: `Own Correction ${suffix}` },
    ])

    const corrected = await historyRows()
    const noDate = await callWithoutName('admin', null)

    expect(noDate.error).toBeNull()
    expect((await target()).full_name).toBe(`Own Correction ${suffix}`)
    expect(await rowsSince(corrected)).toEqual([])

    const newDate = await callWithoutName('admin', '1977-07-07')

    expect(newDate.error).toBeNull()
    const stored = await target()
    expect(stored.full_name).toBe(`Own Correction ${suffix}`)
    expect(stored.date_of_birth).toBe('1977-07-07')
    expect(await rowsSince(corrected)).toEqual([
      { field: 'date_of_birth', new_value: '1977-07-07' },
    ])
  })

  it('refuses a blank name and keeps the stored one', async () => {
    const permitted = await call('admin', 'Kept Before Blank', null)
    expect(permitted.error).toBeNull()

    const res = await call('admin', '   ', null)

    expect(res.error?.message ?? 'no error').toMatch(/invalid_input/)
    expect((await target()).full_name).toBe('Kept Before Blank')
  })

  it('answers user_not_found for an unknown person', async () => {
    const res = await callWithoutName('admin', null, '00000000-0000-4000-a000-00000000dead')

    expect(res.error?.message ?? 'no error').toMatch(/user_not_found/)
  })

  it.each([
    ['an admin of another organisation', 'foreign', /user_not_found/],
    ['an instructor', 'instructor', /not_admin/],
    ['a student', 'student', /not_admin/],
    ['a visitor', 'visitor', /permission denied/],
    ['a deactivated admin', 'deactivated', /not_admin|admin_not_found/],
  ])('refuses %s', async (_who, key, reason) => {
    const permitted = await callWithoutName('admin', '1986-06-06')
    expect(permitted.error).toBeNull()

    const res = await callWithoutName(key, '1999-09-09')

    expect(res.error?.message ?? 'no error').toMatch(reason)
    expect((await target()).date_of_birth).toBe('1986-06-06')
  })
})
