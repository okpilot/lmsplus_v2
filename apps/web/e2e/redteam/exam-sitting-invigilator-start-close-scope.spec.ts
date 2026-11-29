/**
 * Red Team Spec: start_exam_sitting / close_exam_sitting staff scope (Vectors OA, OB, OC, #1778)
 *
 * OA: same-org instructor B (not the invigilator) calls start/close on sittings instructor C
 * invigilates in every refusal state (closed, day-ended, tomorrow, open, scheduled). Expected: B gets
 * `sitting_not_found` for every state; no status token leaks. CONTROL: C gets the state token
 * (`sitting_closed`, `sitting_day_ended`, `sitting_not_due`, `sitting_not_scheduled`, `sitting_not_open`).
 *
 * OB: C invigilates; the admin reassigns the sitting to D. Expected: C (live JWT) gets
 * `sitting_not_found` on start and, once D started it, on close; no started/closed audit names C.
 * CONTROL: D starts and closes it.
 *
 * OC: E invigilates; E's users.organization_id moves to the cross org. Expected: E (live JWT) gets
 * `sitting_not_found` on start and close; the sitting stays scheduled. CONTROL: after the org is
 * restored, E starts and closes it.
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
  insertSittingRow,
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
type Fn = 'start_exam_sitting' | 'close_exam_sitting'

const MARKER = 'redteam-sit-startclose'
const INS_B = { email: `${MARKER}-b@lmsplus.local`, password: `${MARKER}-b-2026!` }
const INS_C = { email: `${MARKER}-c@lmsplus.local`, password: `${MARKER}-c-2026!` }
const INS_D = { email: `${MARKER}-d@lmsplus.local`, password: `${MARKER}-d-2026!` }
const INS_E = { email: `${MARKER}-e@lmsplus.local`, password: `${MARKER}-e-2026!` }
const DAY_MS = 24 * 60 * 60 * 1000

async function callRow(client: SupabaseClient, fn: Fn, sittingId: string) {
  const { data, error } = await client.rpc(fn, { p_sitting_id: sittingId })
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
  return { error: error?.message ?? null, row }
}

async function call(client: SupabaseClient, fn: Fn, sittingId: string): Promise<string | null> {
  return (await callRow(client, fn, sittingId)).error
}

function expectStartRow(row: Record<string, unknown> | null, invigilatorActive: boolean) {
  expect(row).not.toBeNull()
  expect(Object.keys(row ?? {}).sort()).toEqual([
    'codes_restamped',
    'entries_without_code',
    'invigilator_active',
    'started_at',
  ])
  expect(Number.isNaN(Date.parse(String(row?.started_at)))).toBe(false)
  expect(row).toMatchObject({
    codes_restamped: 0,
    entries_without_code: 0,
    invigilator_active: invigilatorActive,
  })
}

function expectCloseRow(row: Record<string, unknown> | null) {
  expect(row).not.toBeNull()
  expect(Object.keys(row ?? {}).sort()).toEqual([
    'absent_count',
    'attempts_running',
    'closed_at',
    'codes_voided',
  ])
  expect(Number.isNaN(Date.parse(String(row?.closed_at)))).toBe(false)
  expect(row).toMatchObject({ codes_voided: 0, attempts_running: 0, absent_count: 0 })
}

async function sittingRow(admin: Admin, sittingId: string) {
  const { data, error } = await admin
    .from('exam_sittings')
    .select('status, started_by, closed_by, invigilator_id, deleted_at')
    .eq('id', sittingId)
    .single()
  if (error || !data) throw new Error(`sitting ${sittingId}: ${error?.message}`)
  return data
}

async function auditActors(admin: Admin, sittingId: string): Promise<string[]> {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id')
    .eq('resource_id', sittingId)
    .in('event_type', ['exam_sitting.started', 'exam_sitting.closed'])
  if (error) throw new Error(`audit ${sittingId}: ${error.message}`)
  return (data ?? []).map((r) => r.actor_id as string)
}

test.describe('Red Team: start/close sitting staff scope (OA, OB, OC)', () => {
  let admin: Admin
  let egmontAdmin: SupabaseClient
  let orgId: string
  let crossOrgId: string
  let insB: SupabaseClient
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
    await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
    insCId = await upsertUser(admin, INS_C.email, INS_C.password, orgId, 'instructor')
    insDId = await upsertUser(admin, INS_D.email, INS_D.password, orgId, 'instructor')
    insEId = await upsertUser(admin, INS_E.email, INS_E.password, orgId, 'instructor')
    insB = await createAuthenticatedClient(INS_B.email, INS_B.password)
    insC = await createAuthenticatedClient(INS_C.email, INS_C.password)
    insD = await createAuthenticatedClient(INS_D.email, INS_D.password)
    insE = await createAuthenticatedClient(INS_E.email, INS_E.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      const { error: orgErr } = await admin
        .from('users')
        .update({ organization_id: orgId })
        .eq('id', insEId)
      if (orgErr) errors.push(`restore E org: ${orgErr.message}`)
    } catch (e) {
      errors.push(`restore E org: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('OA: a non-invigilator instructor gets sitting_not_found in every refusal state', async () => {
    // Day-ended scheduled sitting: service-role insert, invigilator C.
    const dayEnded = await insertSittingRow(admin, {
      orgId,
      adminId: track.adminId,
      scheduledAt: new Date(Date.now() - DAY_MS),
    })
    track.sittingIds.push(dayEnded)
    const { error: invErr } = await admin
      .from('exam_sittings')
      .update({ invigilator_id: insCId })
      .eq('id', dayEnded)
    expect(invErr).toBeNull()
    expect(await call(insB, 'start_exam_sitting', dayEnded), 'B start day-ended').toMatch(
      /sitting_not_found/,
    )
    expect(await call(insC, 'start_exam_sitting', dayEnded), 'C start day-ended').toMatch(
      /sitting_day_ended/,
    )

    const tomorrow = await createSittingRpc(egmontAdmin, insCId, new Date(Date.now() + DAY_MS))
    track.sittingIds.push(tomorrow)
    const scheduled = await createSittingRpc(egmontAdmin, insCId)
    track.sittingIds.push(scheduled)
    const open = await createSittingRpc(egmontAdmin, insCId)
    track.sittingIds.push(open)
    const closed = await createSittingRpc(egmontAdmin, insCId)
    track.sittingIds.push(closed)
    expect(await call(egmontAdmin, 'start_exam_sitting', open), 'admin start open').toBeNull()
    expect(await call(egmontAdmin, 'start_exam_sitting', closed), 'admin start closed').toBeNull()
    expect(await call(egmontAdmin, 'close_exam_sitting', closed), 'admin close closed').toBeNull()

    const cases: { fn: Fn; id: string; token: RegExp; label: string }[] = [
      { fn: 'start_exam_sitting', id: tomorrow, token: /sitting_not_due/, label: 'start tomorrow' },
      { fn: 'start_exam_sitting', id: open, token: /sitting_not_scheduled/, label: 'start open' },
      { fn: 'start_exam_sitting', id: closed, token: /sitting_closed/, label: 'start closed' },
      { fn: 'close_exam_sitting', id: scheduled, token: /sitting_not_open/, label: 'close sched' },
      { fn: 'close_exam_sitting', id: closed, token: /sitting_closed/, label: 'close closed' },
    ]
    const before = new Map<string, unknown>()
    for (const id of [tomorrow, scheduled, open, closed])
      before.set(id, await sittingRow(admin, id))
    for (const c of cases) {
      expect(await call(insB, c.fn, c.id), `B ${c.label}`).toMatch(/sitting_not_found/)
      // CONTROL: the invigilator sees the state token B must not.
      expect(await call(insC, c.fn, c.id), `C ${c.label}`).toMatch(c.token)
    }
    for (const [id, row] of before) expect(await sittingRow(admin, id), id).toEqual(row)
  })

  test('OB: a reassigned-away invigilator cannot start or close', async () => {
    const sid = await createSittingRpc(egmontAdmin, insCId)
    track.sittingIds.push(sid)
    const { error: upErr } = await egmontAdmin.rpc('update_exam_sitting', {
      p_sitting_id: sid,
      p_invigilator_id: insDId,
    })
    expect(upErr?.message ?? null, 'reassign').toBeNull()

    expect(await call(insC, 'start_exam_sitting', sid), 'C start after reassign').toMatch(
      /sitting_not_found/,
    )
    expect(await sittingRow(admin, sid)).toMatchObject({ status: 'scheduled', started_by: null })
    // CONTROL: the new invigilator starts it.
    const dStart = await callRow(insD, 'start_exam_sitting', sid)
    expect(dStart.error, 'D start').toBeNull()
    expectStartRow(dStart.row, true)
    expect(await call(insC, 'close_exam_sitting', sid), 'C close after reassign').toMatch(
      /sitting_not_found/,
    )
    expect(await sittingRow(admin, sid)).toMatchObject({ status: 'open', closed_by: null })
    const dClose = await callRow(insD, 'close_exam_sitting', sid)
    expect(dClose.error, 'D close').toBeNull()
    expectCloseRow(dClose.row)
    expect(await sittingRow(admin, sid)).toMatchObject({
      status: 'closed',
      started_by: insDId,
      closed_by: insDId,
    })
    expect(await auditActors(admin, sid)).toEqual([insDId, insDId])
  })

  test('OC: an invigilator moved to another org cannot start or close', async () => {
    const sid = await createSittingRpc(egmontAdmin, insEId)
    track.sittingIds.push(sid)
    const { data: moved, error: mvErr } = await admin
      .from('users')
      .update({ organization_id: crossOrgId })
      .eq('id', insEId)
      .select('id')
    if (mvErr || !moved?.length) throw new Error(`move E: ${mvErr?.message ?? '0 rows'}`)

    expect(await call(insE, 'start_exam_sitting', sid), 'E moved start').toMatch(
      /sitting_not_found/,
    )
    expect(await call(insE, 'close_exam_sitting', sid), 'E moved close').toMatch(
      /sitting_not_found/,
    )
    expect(await sittingRow(admin, sid)).toMatchObject({ status: 'scheduled', started_by: null })
    expect(await auditActors(admin, sid)).toEqual([])

    // CONTROL: restored to the sitting's org, E starts and closes it.
    const { error: rsErr } = await admin
      .from('users')
      .update({ organization_id: orgId })
      .eq('id', insEId)
    expect(rsErr).toBeNull()
    const eStart = await callRow(insE, 'start_exam_sitting', sid)
    expect(eStart.error, 'E restored start').toBeNull()
    expectStartRow(eStart.row, true)
    const eClose = await callRow(insE, 'close_exam_sitting', sid)
    expect(eClose.error, 'E restored close').toBeNull()
    expectCloseRow(eClose.row)
    expect(await sittingRow(admin, sid)).toMatchObject({
      status: 'closed',
      started_by: insEId,
      closed_by: insEId,
    })
  })
})
