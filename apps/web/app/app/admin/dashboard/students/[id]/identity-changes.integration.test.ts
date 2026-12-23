// App-layer integration tier: who changed a name, against real Postgres under real RLS.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { getIdentityChanges } from './identity-changes'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const adminEmail = `int-ic-admin-${suffix}@test.local`

let orgId = ''
let otherOrgId = ''
let ids: Record<'admin' | 'off' | 'student' | 'outside', string>

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `int-ic ${suffix}`, slug: `int-ic-${suffix}` })
  otherOrgId = await createTestOrg({ admin, name: `int-ic2 ${suffix}`, slug: `int-ic2-${suffix}` })
  const make = (org: string, key: string, role: 'admin' | 'student', fullName: string) =>
    createTestUser({
      admin,
      orgId: org,
      email: key === 'admin' ? adminEmail : `int-ic-${key}-${suffix}@test.local`,
      password,
      role,
      fullName,
    })
  ids = {
    admin: await make(orgId, 'admin', 'admin', 'Ann Admin'),
    off: await make(orgId, 'off', 'admin', 'Otto Gone'),
    student: await make(orgId, 'student', 'student', 'Stu Dent'),
    outside: await make(otherOrgId, 'outside', 'admin', 'Eve Other'),
  }
  const inserted = await admin.from('user_identity_changes').insert(
    [ids.off, ids.outside].map((changed_by, index) => ({
      organization_id: orgId,
      user_id: ids.student,
      changed_by,
      field: 'full_name',
      old_value: 'Old',
      new_value: 'New',
      created_at: `2026-12-0${2 - index}T09:00:00Z`,
    })),
  )
  if (inserted.error) throw new Error(`changes seed: ${inserted.error.message}`)
  const off = await admin
    .from('users')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', ids.off)
    .select('id')
  if (off.error || off.data?.length !== 1) throw new Error('deactivation seed failed')
}, 90_000)

afterAll(async () => {
  const { error } = await admin
    .from('user_identity_changes')
    .delete()
    .eq('user_id', ids?.student)
    .select('id')
  if (error) console.error('changes cleanup:', error.message)
  await cleanupTestData({ admin, orgId, userIds: [ids?.admin, ids?.off, ids?.student] })
  await cleanupTestData({ admin, orgId: otherOrgId, userIds: [ids?.outside] })
}, 60_000)

describe('getIdentityChanges (app-layer integration)', () => {
  it('names a deactivated administrator and hides a person of another organisation', async () => {
    await signInAs(adminEmail, password)

    const { changes } = await getIdentityChanges(ids.student, 1)

    expect(changes.map((change) => change.changedBy)).toEqual([
      'Otto Gone (deactivated)',
      'Former user',
    ])
  })
})
