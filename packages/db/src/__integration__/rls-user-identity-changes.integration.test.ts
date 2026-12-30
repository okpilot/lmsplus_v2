import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

// #2319: who sees the change history of name and date of birth.

const PASSWORD = 'test-pass-123'
const admin = getAdminClient()
const suffix = fixtureSuffix()

let orgId: string
let otherOrgId: string
const clients: Record<string, SupabaseClient> = {}
const ids: Record<string, string> = {}
const orgUsers: Record<string, string[]> = {}

async function mk(org: string, role: 'admin' | 'instructor' | 'student', tag: string) {
  const email = `${tag}-hist-${suffix}@test.local`
  const id = await createTestUser({ admin, orgId: org, email, password: PASSWORD, role })
  ids[tag] = id
  orgUsers[org] = [...(orgUsers[org] ?? []), id]
  clients[tag] = await getAuthenticatedClient({ email, password: PASSWORD })
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `Hist ${suffix}`, slug: `hist-${suffix}` })
  otherOrgId = await createTestOrg({
    admin,
    name: `Hist other ${suffix}`,
    slug: `hist-other-${suffix}`,
  })
  await mk(orgId, 'admin', 'admin')
  await mk(orgId, 'instructor', 'instructor')
  await mk(orgId, 'student', 'a')
  await mk(orgId, 'student', 'b')
  await mk(orgId, 'admin', 'gone')
  await mk(otherOrgId, 'admin', 'foreignAdmin')
  await mk(otherOrgId, 'student', 'foreignStudent')
  const { error } = await admin
    .from('users')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', ids.gone as string)
  if (error) throw new Error(`deactivate: ${error.message}`)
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
    await cleanupTestData({ admin, orgId: org, userIds: orgUsers[org] ?? [] })
  }
})

/** Each student changes the own name, so each has a change row. */
async function makeHistory() {
  for (const tag of ['a', 'b', 'foreignStudent']) {
    const { error } = await (clients[tag] as SupabaseClient)
      .from('users')
      .update({ full_name: `Renamed ${tag} ${fixtureSuffix()}` })
      .eq('id', ids[tag] as string)
    expect(error).toBeNull()
  }
}

async function visibleUsers(who: string) {
  const { data, error } =
    who === 'gone'
      ? await asPerson(ids.gone as string).rows('SELECT user_id FROM user_identity_changes')
      : await (clients[who] as SupabaseClient).from('user_identity_changes').select('user_id')
  const seen = new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id))
  return { seen: [...seen].sort(), error }
}

const sorted = (...tags: string[]) => tags.map((t) => ids[t] as string).sort()

describe('visibility of the change history', () => {
  it.each([
    ['an admin sees the changes of the own organisation only', 'admin', ['a', 'b']],
    ['an admin of another organisation sees only theirs', 'foreignAdmin', ['foreignStudent']],
    ['a student sees only the own changes', 'a', ['a']],
    ['an instructor sees no changes of students', 'instructor', []],
    ['a deactivated admin sees nothing', 'gone', []],
  ])('%s', async (_label, who, expected) => {
    await makeHistory()
    // Rows of both organisations exist, so an empty answer is a refusal.
    const all = await admin
      .from('user_identity_changes')
      .select('user_id')
      .in('user_id', sorted('a', 'b', 'foreignStudent'))
    expect(new Set((all.data ?? []).map((r) => r.user_id)).size).toBe(3)

    const { seen, error } = await visibleUsers(who)

    expect(error).toBeNull()
    expect(seen).toEqual(sorted(...expected))
  })

  it('refuses a visitor', async () => {
    await makeHistory()

    const { seen, error } = await visibleUsers('visitor')

    expect(error?.code).toBe('42501')
    expect(seen).toEqual([])
  })
})
