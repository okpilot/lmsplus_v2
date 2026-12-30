/**
 * Red Team Spec: admit_sitting_entry by a deactivated or demoted invigilator (Vector OH, #1778)
 *
 * F invigilates an open sitting and holds a live JWT. The admin client sets F's users.deleted_at,
 * then (restored) demotes F to role student. Expected: `not_authenticated`, then `not_staff`; the entry
 * stays unadmitted and no `exam_sitting.entry_admitted` row exists.
 * CONTROL: restored to a live instructor, F admits the entry.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; afterEach restores F and soft-deletes the
 * tracked fixtures (cleanupSittingFixtures).
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  insertEntry,
  insertMarkedSubject,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedRedTeamAdmin,
  seedRedTeamStudent,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = 'redteam-sit-admit-deact'
const INS_F = { email: `${MARKER}-f@lmsplus.local`, password: `${MARKER}-f-2026!` }

const UNADMITTED = {
  id_checked_at: null,
  id_checked_by: null,
  admitted_at: null,
  admitted_by: null,
  deleted_at: null,
}

async function entryState(admin: Admin, entryId: string) {
  const { data, error } = await admin
    .from('exam_sitting_entries')
    .select('id_checked_at, id_checked_by, admitted_at, admitted_by, deleted_at')
    .eq('id', entryId)
    .single()
  if (error || !data) throw new Error(`entry ${entryId}: ${error?.message}`)
  return data
}

async function admittedActors(admin: Admin, sittingId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id')
    .eq('resource_id', sittingId)
    .eq('event_type', 'exam_sitting.entry_admitted')
  if (error) throw new Error(`audit ${sittingId}: ${error.message}`)
  return (data ?? []).map((r) => r.actor_id as string)
}

test.describe('Red Team: admit_sitting_entry deactivated or demoted invigilator (OH)', () => {
  let admin: Admin
  let egmontAdmin: SupabaseClient
  let insF: SupabaseClient
  let insFId: string
  let orgId: string
  let studentId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  async function setF(patch: { deleted_at?: string | null; role?: string }) {
    const { data, error } = await admin.from('users').update(patch).eq('id', insFId).select('id')
    if (error || !data?.length) throw new Error(`update F: ${error?.message ?? '0 rows'}`)
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const s = await seedRedTeamStudent()
    orgId = a.orgId
    track.adminId = a.adminUserId
    studentId = s.victimUserId
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    insFId = await upsertUser(admin, INS_F.email, INS_F.password, orgId, 'instructor')
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      await setF({ deleted_at: null, role: 'instructor' })
    } catch (e) {
      errors.push(`restore F: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('OH: a deactivated or demoted invigilator with a live JWT is refused', async () => {
    await setF({ deleted_at: null, role: 'instructor' })
    insF = await createAuthenticatedClient(INS_F.email, INS_F.password)
    const sid = await createSittingRpc(egmontAdmin, insFId)
    track.sittingIds.push(sid)
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: studentId, subjectId })
    const { error: startErr } = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(startErr?.message ?? null, 'admin start').toBeNull()

    const admit = async () =>
      (await insF.rpc('admit_sitting_entry', { p_entry_id: eid })).error?.message ?? null

    expect(await entryState(admin, eid), 'before deactivated F').toEqual(UNADMITTED)
    await setF({ deleted_at: new Date().toISOString() })
    expect(await admit(), 'deactivated F').toBe('not_authenticated')
    expect(await entryState(admin, eid), 'after deactivated F').toEqual(UNADMITTED)

    await setF({ deleted_at: null, role: 'student' })
    // The restore ended the sign-in too, so F signs in again.
    insF = await createAuthenticatedClient(INS_F.email, INS_F.password)
    expect(await entryState(admin, eid), 'before demoted F').toEqual(UNADMITTED)
    expect(await admit(), 'demoted F').toMatch(/not_staff/)
    expect(await entryState(admin, eid), 'after demoted F').toEqual(UNADMITTED)
    expect(await admittedActors(admin, sid)).toEqual([])

    // CONTROL: the JWT of the demoted F admits once F is a live instructor again.
    await setF({ role: 'instructor' })
    expect(await admit(), 'restored F').toBeNull()
    expect(await entryState(admin, eid)).toMatchObject({ admitted_by: insFId, deleted_at: null })
    expect(await admittedActors(admin, sid)).toEqual([insFId])
  })
})
