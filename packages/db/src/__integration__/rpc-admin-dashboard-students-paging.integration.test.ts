import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcRows } from './guards'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

// #1904: get_admin_dashboard_students clamps p_limit (1..1000, default 10) and p_offset (>= 0).

const PASSWORD = 'test-pass-123'
const STUDENT_COUNT = 12

type Row = { id: string; total_count: number | string }

describe('get_admin_dashboard_students paging clamp', () => {
  const admin = getAdminClient()
  let orgId = ''
  const userIds: string[] = []
  let orgAdmin: SupabaseClient

  async function page(args: { p_limit?: number | null; p_offset?: number | null }) {
    const { data, error } = await orgAdmin.rpc('get_admin_dashboard_students', {
      p_status: null,
      p_sort: 'name',
      p_dir: 'asc',
      ...args,
    })
    expect(error).toBeNull()
    return requireRpcRows<Row>(data, 'get_admin_dashboard_students')
  }

  beforeAll(async () => {
    const suffix = fixtureSuffix()
    orgId = await createTestOrg({
      admin,
      name: `Test Org paging ${suffix}`,
      slug: `test-paging-${suffix}`,
    })
    const adminEmail = `admin-paging-${suffix}@test.local`
    userIds.push(
      await createTestUser({ admin, orgId, email: adminEmail, password: PASSWORD, role: 'admin' }),
    )
    for (let i = 0; i < STUDENT_COUNT; i++) {
      const n = String(i).padStart(2, '0')
      userIds.push(
        await createTestUser({
          admin,
          orgId,
          email: `student${n}-paging-${suffix}@test.local`,
          password: PASSWORD,
          role: 'student',
          fullName: `Paging Student ${n}`,
        }),
      )
    }
    orgAdmin = await getAuthenticatedClient({ email: adminEmail, password: PASSWORD })
  }, 120_000)

  afterAll(async () => {
    await cleanupTestData({ admin, orgId: orgId || undefined, userIds })
  })

  it('p_limit -1 returns the default page of 10 without error', async () => {
    const rows = await page({ p_limit: -1, p_offset: 0 })
    expect(rows).toHaveLength(10)
  })

  it('p_limit null returns the default page of 10, not the whole roster', async () => {
    const rows = await page({ p_limit: null, p_offset: 0 })
    expect(rows).toHaveLength(10)
  })

  // The 1000 cap itself is not reachable with this roster; this pins only that an oversize limit is accepted.
  it('p_limit 5000 returns the whole small roster without error', async () => {
    const rows = await page({ p_limit: 5000, p_offset: 0 })
    expect(rows).toHaveLength(STUDENT_COUNT)
  })

  it('p_offset -5 returns the same first page as offset 0', async () => {
    const base = await page({ p_limit: 10, p_offset: 0 })
    expect(base).toHaveLength(10)
    const rows = await page({ p_limit: 10, p_offset: -5 })
    expect(rows.map((r) => r.id)).toEqual(base.map((r) => r.id))
  })

  // OFFSET NULL already reads as OFFSET 0 in PostgreSQL, so this pins the outcome, not the clamp.
  it('p_offset null returns the same first page as offset 0', async () => {
    const base = await page({ p_limit: 10, p_offset: 0 })
    expect(base).toHaveLength(10)
    const rows = await page({ p_limit: 10, p_offset: null })
    expect(rows.map((r) => r.id)).toEqual(base.map((r) => r.id))
  })

  it('total_count is unchanged by the clamp', async () => {
    const base = await page({ p_limit: 10, p_offset: 0 })
    const expected = Number(base[0]?.total_count)
    expect(expected).toBe(STUDENT_COUNT)
    for (const args of [
      { p_limit: -1, p_offset: -5 },
      { p_limit: null, p_offset: null },
      { p_limit: 5000, p_offset: 0 },
    ]) {
      const rows = await page(args)
      expect(Number(rows[0]?.total_count)).toBe(expected)
    }
  })
})
