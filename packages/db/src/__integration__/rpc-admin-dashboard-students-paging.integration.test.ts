import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcRows } from './guards'
import { psql } from './psql'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

// #1904: get_admin_dashboard_students clamps p_limit (1..1000, default 10) and p_offset (>= 0).

const PASSWORD = 'test-pass-123'
const STUDENT_COUNT = 12
const CAP_EXTRA = 1001

type Row = { id: string; total_count: number | string }

describe('get_admin_dashboard_students paging clamp', () => {
  const admin = getAdminClient()
  let orgId = ''
  const userIds: string[] = []
  let orgAdmin: SupabaseClient
  let suffix = ''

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
    suffix = fixtureSuffix()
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

  it('p_limit 5000 returns exactly 1000 rows when the roster exceeds 1000', () => {
    const zero = '00000000-0000-0000-0000-000000000000'
    const r = psql(`
BEGIN;
CREATE TEMP TABLE ids ON COMMIT DROP AS SELECT gen_random_uuid() id, g FROM generate_series(1, ${CAP_EXTRA}) g;
INSERT INTO auth.users (id, instance_id, aud, role, email)
  SELECT id, '${zero}', 'authenticated', 'authenticated', 'cap' || g || '-${suffix}@test.local' FROM ids;
INSERT INTO public.users (id, organization_id, email, full_name, role)
  SELECT id, '${orgId}', 'cap' || g || '-${suffix}@test.local', 'cap', 'student' FROM ids;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"${userIds[0]}","role":"authenticated"}', true) \\g /dev/null
SELECT count(*), max(total_count) FROM get_admin_dashboard_students(p_status => NULL, p_sort => 'name', p_dir => 'asc', p_limit => 5000, p_offset => 0);
ROLLBACK;
`)
    expect(r.err).toBe('')
    const last = r.out.split('\n').filter(Boolean).at(-1)
    expect(last).toBe(`1000|${STUDENT_COUNT + CAP_EXTRA}`)
  }, 60_000)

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
