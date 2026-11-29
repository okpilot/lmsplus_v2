/**
 * Red Team Spec: invigilation staff reads after the invigilator loses authority (Vectors NY, NZ, #1778)
 *
 * NY: instructor C invigilates a sitting; the admin reassigns it to instructor D via
 * update_exam_sitting. Expected: C (live JWT) gets `sitting_not_found` from get_invigilation_sitting
 * and list_invigilation_roster and no longer sees it in list_my_invigilation_sittings; D reads it.
 * CONTROL: before the reassign, C reads it and D gets `sitting_not_found`.
 *
 * NZ: instructor E invigilates a sitting, then E's users.organization_id moves to the cross org.
 * Expected: E (live JWT) gets `sitting_not_found` from both readers and the sitting is absent from
 * list_my_invigilation_sittings. CONTROL: before the move, E reads it.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; afterEach restores E's org and soft-deletes the
 * tracked sittings (cleanupSittingFixtures, per-step accumulator).
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = 'redteam-sit-stale-inv'
const INS_C = { email: `${MARKER}-c@lmsplus.local`, password: `${MARKER}-c-2026!` }
const INS_D = { email: `${MARKER}-d@lmsplus.local`, password: `${MARKER}-d-2026!` }
const INS_E = { email: `${MARKER}-e@lmsplus.local`, password: `${MARKER}-e-2026!` }

const readers = (sittingId: string) => [
  { fn: 'get_invigilation_sitting', args: { p_sitting_id: sittingId } },
  {
    fn: 'list_invigilation_roster',
    args: { p_sitting_id: sittingId, p_limit: 50, p_offset: 0 },
  },
]

async function listMyToday(client: SupabaseClient): Promise<string[]> {
  const { data, error } = await client.rpc('list_my_invigilation_sittings', {
    p_scope: 'today',
    p_limit: 100,
    p_offset: 0,
  })
  if (error) throw new Error(`list_my_invigilation_sittings: ${error.message}`)
  return ((data ?? []) as { sitting_id: string }[]).map((r) => r.sitting_id)
}

async function expectReads(client: SupabaseClient, sittingId: string, label: string) {
  for (const c of readers(sittingId)) {
    const { error } = await client.rpc(c.fn, c.args)
    expect(error?.message ?? null, `${label} ${c.fn}`).toBeNull()
  }
}

async function expectRefused(client: SupabaseClient, sittingId: string, label: string) {
  for (const c of readers(sittingId)) {
    const { error } = await client.rpc(c.fn, c.args)
    expect(error?.message ?? `${label} ${c.fn}: no error`, `${label} ${c.fn}`).toMatch(
      /sitting_not_found/,
    )
  }
}

test.describe('Red Team: invigilator stale authority on staff reads (NY, NZ)', () => {
  let admin: Admin
  let egmontAdmin: SupabaseClient
  let orgId: string
  let crossOrgId: string
  let insC: SupabaseClient
  let insD: SupabaseClient
  let insE: SupabaseClient
  let insCId: string
  let insDId: string
  let insEId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const cross = await seedCrossOrgAdmin()
    orgId = a.orgId
    crossOrgId = cross.orgId
    track.adminId = a.adminUserId
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    insCId = await upsertUser(admin, INS_C.email, INS_C.password, orgId, 'instructor')
    insDId = await upsertUser(admin, INS_D.email, INS_D.password, orgId, 'instructor')
    insEId = await upsertUser(admin, INS_E.email, INS_E.password, orgId, 'instructor')
    insC = await createAuthenticatedClient(INS_C.email, INS_C.password)
    insD = await createAuthenticatedClient(INS_D.email, INS_D.password)
    insE = await createAuthenticatedClient(INS_E.email, INS_E.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const { error: orgErr } = await admin
      .from('users')
      .update({ organization_id: orgId })
      .eq('id', insEId)
    if (orgErr) errors.push(`restore E org: ${orgErr.message}`)
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('NY: a reassigned-away invigilator loses get, roster and list_my access', async () => {
    const sid = await createSittingRpc(egmontAdmin, insCId)
    track.sittingIds.push(sid)

    // CONTROL: C is the invigilator, D is not.
    await expectReads(insC, sid, 'C before')
    expect(await listMyToday(insC), 'C list_my before').toContain(sid)
    await expectRefused(insD, sid, 'D before')
    expect(await listMyToday(insD), 'D list_my before').not.toContain(sid)

    const { error: upErr } = await egmontAdmin.rpc('update_exam_sitting', {
      p_sitting_id: sid,
      p_invigilator_id: insDId,
    })
    expect(upErr?.message ?? null, 'reassign').toBeNull()

    await expectRefused(insC, sid, 'C after')
    expect(await listMyToday(insC), 'C list_my after').not.toContain(sid)
    await expectReads(insD, sid, 'D after')
    expect(await listMyToday(insD), 'D list_my after').toContain(sid)
  })

  test('NZ: an invigilator moved to another org loses get, roster and list_my access', async () => {
    const sid = await createSittingRpc(egmontAdmin, insEId)
    track.sittingIds.push(sid)

    // CONTROL: E reads its own sitting while in the sitting's org.
    await expectReads(insE, sid, 'E before')
    expect(await listMyToday(insE), 'E list_my before').toContain(sid)

    const { data: moved, error: mvErr } = await admin
      .from('users')
      .update({ organization_id: crossOrgId })
      .eq('id', insEId)
      .select('id')
    if (mvErr || !moved?.length) throw new Error(`move E: ${mvErr?.message ?? '0 rows'}`)

    await expectRefused(insE, sid, 'E moved')
    expect(await listMyToday(insE), 'E list_my moved').not.toContain(sid)
  })
})
