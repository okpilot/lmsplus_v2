/**
 * Red Team Vector PL: direct PostgREST reads of public.counted_student_responses
 * (mig 20261130000850, security_invoker view over student_responses).
 *
 * PL1 — anon SELECT is denied (42501).
 * PL2 — same-org peer student filtering on the victim's student_id gets zero rows.
 * PL3 — cross-org admin filtering on the victim's student_id gets zero rows.
 * PL4 — unfiltered peer read returns only the caller's own rows.
 * Controls: the victim reads its own seeded rows through the view; the same-org admin
 * (instructors_read_students) reads the victim's rows through the view.
 * Spec creates no rows: seedVictimResponses rows are append-only persistent seed.
 */

import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedVictimResponses } from './helpers/seed-responses'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
  seedRedTeamStudent,
  seedRedTeamUsers,
} from './helpers/seed-users'

const VIEW = 'counted_student_responses'
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>

async function rowsFor(client: Client, studentId: string) {
  const { data, error } = await client
    .from(VIEW)
    .select('id, student_id')
    .eq('student_id', studentId)
  expect(error).toBeNull()
  expect(Array.isArray(data)).toBe(true)
  return (data ?? []) as { id: string; student_id: string }[]
}

test.describe('Red Team: counted_student_responses view isolation (Vector PL)', () => {
  let victimUserId: string
  let attackerUserId: string
  let victimClient: Client
  let attackerClient: Client
  let sameOrgAdminClient: Client
  let crossOrgAdminClient: Client

  test.beforeAll(async () => {
    const users = await seedRedTeamUsers()
    attackerUserId = users.attackerUserId
    await seedVictimResponses()
    const victim = await seedRedTeamStudent()
    victimUserId = victim.victimUserId
    await seedRedTeamAdmin()
    const crossAdmin = await seedCrossOrgAdmin()
    victimClient = await createAuthenticatedClient(victim.email, victim.password)
    attackerClient = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
    sameOrgAdminClient = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    crossOrgAdminClient = await createAuthenticatedClient(crossAdmin.email, crossAdmin.password)
  })

  test('control: victim reads own rows; same-org admin reads victim rows', async () => {
    const own = await rowsFor(victimClient, victimUserId)
    expect(own.length).toBeGreaterThanOrEqual(8)
    const staff = await rowsFor(sameOrgAdminClient, victimUserId)
    expect(staff.length).toBe(own.length)
  })

  test('PL1: anon SELECT on the view is denied', async () => {
    expect(ANON_KEY).not.toBe('')
    const anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data, error } = await anon.from(VIEW).select('id').eq('student_id', victimUserId)
    expect(error?.code).toBe('42501')
    expect(data).toBeNull()
  })

  test('PL2: same-org peer student cannot read victim rows via the view', async () => {
    expect((await rowsFor(victimClient, victimUserId)).length).toBeGreaterThan(0)
    expect(await rowsFor(attackerClient, victimUserId)).toEqual([])
  })

  test('PL3: cross-org admin cannot read victim rows via the view', async () => {
    expect((await rowsFor(sameOrgAdminClient, victimUserId)).length).toBeGreaterThan(0)
    expect(await rowsFor(crossOrgAdminClient, victimUserId)).toEqual([])
  })

  test('PL4: unfiltered peer read returns only own rows', async () => {
    expect((await rowsFor(victimClient, victimUserId)).length).toBeGreaterThan(0)
    const { data, error } = await attackerClient.from(VIEW).select('id, student_id').limit(1000)
    expect(error).toBeNull()
    const rows = (data ?? []) as { student_id: string }[]
    for (const r of rows) expect(r.student_id).toBe(attackerUserId)
    expect(rows.some((r) => r.student_id === victimUserId)).toBe(false)
  })
})
