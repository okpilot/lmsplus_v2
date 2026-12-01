/**
 * Red Team Spec: admit_sitting_entry staff scope and the admission columns (Vectors OD, OE, OF, OG, #1778)
 *
 * OD: same-org instructor B (not the invigilator) admits entries of sittings instructor C invigilates
 * in every state (scheduled, closed, day-ended open, open). Expected: B gets `sitting_not_found` for
 * every state, the entries stay unadmitted and no `exam_sitting.entry_admitted` row names B.
 * CONTROL: C gets the state token (`sitting_not_open`, `sitting_closed`, `sitting_day_ended`) and
 * admits the open sitting's entry.
 *
 * OE: C invigilates; the admin reassigns the sitting to D. Expected: C (live JWT) gets
 * `sitting_not_found`; the entry stays unadmitted. CONTROL: D admits it.
 *
 * OF: E invigilates; E's users.organization_id moves to the cross org. Expected: E (live JWT) gets
 * `sitting_not_found`. CONTROL: after the org is restored, E admits it.
 *
 * OG: the entry's own student calls admit_sitting_entry (`not_staff`), UPDATEs admitted_at /
 * id_checked_at directly (denied) and SELECTs admitted_by / id_checked_by (denied). CONTROL: the
 * student reads their own admitted_at, NULL before and set after the invigilator admits.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; afterEach restores E's org and soft-deletes the
 * tracked fixtures (cleanupSittingFixtures, per-step accumulator).
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  insertEntry,
  insertMarkedSubject,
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
  seedRedTeamStudent,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = 'redteam-sit-admit'
const INS_B = { email: `${MARKER}-b@lmsplus.local`, password: `${MARKER}-b-2026!` }
const INS_C = { email: `${MARKER}-c@lmsplus.local`, password: `${MARKER}-c-2026!` }
const INS_D = { email: `${MARKER}-d@lmsplus.local`, password: `${MARKER}-d-2026!` }
const INS_E = { email: `${MARKER}-e@lmsplus.local`, password: `${MARKER}-e-2026!` }
const DAY_MS = 24 * 60 * 60 * 1000

async function admit(client: SupabaseClient, entryId: string) {
  const { data, error } = await client.rpc('admit_sitting_entry', { p_entry_id: entryId })
  return { data, error: error?.message ?? null }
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

async function admittedAudit(admin: Admin, sittingId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id, metadata')
    .eq('resource_id', sittingId)
    .eq('event_type', 'exam_sitting.entry_admitted')
  if (error) throw new Error(`audit ${sittingId}: ${error.message}`)
  return (data ?? []).map((r) => ({
    actor: r.actor_id as string,
    entry: (r.metadata as Record<string, unknown>).entry_id,
  }))
}

const UNADMITTED = {
  id_checked_at: null,
  id_checked_by: null,
  admitted_at: null,
  admitted_by: null,
  deleted_at: null,
}

test.describe('Red Team: admit_sitting_entry scope (OD, OE, OF, OG)', () => {
  let admin: Admin
  let egmontAdmin: SupabaseClient
  let student: SupabaseClient
  let studentId: string
  let orgId: string
  let crossOrgId: string
  let insB: SupabaseClient
  let insC: SupabaseClient
  let insD: SupabaseClient
  let insE: SupabaseClient
  let insBId: string
  let insCId: string
  let insDId: string
  let insEId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  async function entryIn(sittingId: string): Promise<string> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    return insertEntry(admin, { orgId, sittingId, userId: studentId, subjectId })
  }

  async function openSitting(invigilatorId: string) {
    const sid = await createSittingRpc(egmontAdmin, invigilatorId)
    track.sittingIds.push(sid)
    const eid = await entryIn(sid)
    const { error } = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(error?.message ?? null, 'admin start').toBeNull()
    return { sid, eid }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const cross = await seedCrossOrgAdmin()
    const s = await seedRedTeamStudent()
    orgId = a.orgId
    crossOrgId = cross.orgId
    track.adminId = a.adminUserId
    studentId = s.victimUserId
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    student = await createAuthenticatedClient(s.email, s.password)
    insBId = await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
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
      const { error } = await admin
        .from('users')
        .update({ organization_id: orgId })
        .eq('id', insEId)
      if (error) errors.push(`restore E org: ${error.message}`)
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

  test('OD: a non-invigilator instructor gets sitting_not_found in every sitting state', async () => {
    const scheduled = await createSittingRpc(egmontAdmin, insCId)
    track.sittingIds.push(scheduled)
    const scheduledEntry = await entryIn(scheduled)

    const closed = await openSitting(insCId)
    const { error: closeErr } = await egmontAdmin.rpc('close_exam_sitting', {
      p_sitting_id: closed.sid,
    })
    expect(closeErr?.message ?? null, 'admin close').toBeNull()

    const dayEnded = await insertSittingRow(admin, {
      orgId,
      adminId: track.adminId,
      scheduledAt: new Date(Date.now() - DAY_MS),
    })
    track.sittingIds.push(dayEnded)
    const dayEndedEntry = await entryIn(dayEnded)
    const { error: deErr } = await admin
      .from('exam_sittings')
      .update({
        invigilator_id: insCId,
        started_at: new Date(Date.now() - DAY_MS).toISOString(),
        started_by: track.adminId,
      })
      .eq('id', dayEnded)
    expect(deErr).toBeNull()

    const open = await openSitting(insCId)

    const cases = [
      { label: 'scheduled', sid: scheduled, eid: scheduledEntry, token: /sitting_not_open/ },
      { label: 'closed', sid: closed.sid, eid: closed.eid, token: /sitting_closed/ },
      // A concurrent lazy sweep may close the day-ended sitting first.
      {
        label: 'day-ended',
        sid: dayEnded,
        eid: dayEndedEntry,
        token: /sitting_day_ended|sitting_closed/,
      },
    ]
    for (const c of cases) {
      expect(await entryState(admin, c.eid), `${c.label} before`).toEqual(UNADMITTED)
      expect((await admit(insB, c.eid)).error, `B ${c.label}`).toMatch(/sitting_not_found/)
      // CONTROL: the invigilator sees the state token B must not.
      expect((await admit(insC, c.eid)).error, `C ${c.label}`).toMatch(c.token)
      expect(await entryState(admin, c.eid), `${c.label} after`).toEqual(UNADMITTED)
      expect(await admittedAudit(admin, c.sid), `${c.label} audit`).toEqual([])
    }

    expect(await entryState(admin, open.eid)).toEqual(UNADMITTED)
    expect((await admit(insB, open.eid)).error, 'B open').toMatch(/sitting_not_found/)
    expect(await entryState(admin, open.eid), 'open after B').toEqual(UNADMITTED)
    // CONTROL: the invigilator admits the open sitting's entry.
    const c = await admit(insC, open.eid)
    expect(c.error, 'C open').toBeNull()
    expect(c.data).toBeNull()
    const after = await entryState(admin, open.eid)
    expect(after).toMatchObject({ admitted_by: insCId, id_checked_by: insCId, deleted_at: null })
    expect(after.admitted_at).not.toBeNull()
    expect(after.id_checked_at).toBe(after.admitted_at)
    expect(await admittedAudit(admin, open.sid)).toEqual([{ actor: insCId, entry: open.eid }])
    expect((await admittedAudit(admin, open.sid)).map((r) => r.actor)).not.toContain(insBId)
  })

  test('OE: a reassigned-away invigilator cannot admit', async () => {
    const { sid, eid } = await openSitting(insCId)
    const { error: upErr } = await egmontAdmin.rpc('update_exam_sitting', {
      p_sitting_id: sid,
      p_invigilator_id: insDId,
    })
    expect(upErr?.message ?? null, 'reassign').toBeNull()

    expect(await entryState(admin, eid)).toEqual(UNADMITTED)
    expect((await admit(insC, eid)).error, 'C after reassign').toMatch(/sitting_not_found/)
    expect(await entryState(admin, eid), 'after C').toEqual(UNADMITTED)
    expect(await admittedAudit(admin, sid)).toEqual([])
    // CONTROL: the new invigilator admits it.
    expect((await admit(insD, eid)).error, 'D admit').toBeNull()
    expect(await entryState(admin, eid)).toMatchObject({ admitted_by: insDId })
    expect(await admittedAudit(admin, sid)).toEqual([{ actor: insDId, entry: eid }])
  })

  test('OF: an invigilator moved to another org cannot admit', async () => {
    const { sid, eid } = await openSitting(insEId)
    const restore = () => admin.from('users').update({ organization_id: orgId }).eq('id', insEId)
    try {
      const { data: moved, error: mvErr } = await admin
        .from('users')
        .update({ organization_id: crossOrgId })
        .eq('id', insEId)
        .select('id')
      if (mvErr || !moved?.length) throw new Error(`move E: ${mvErr?.message ?? '0 rows'}`)

      expect(await entryState(admin, eid)).toEqual(UNADMITTED)
      expect((await admit(insE, eid)).error, 'E moved').toMatch(/sitting_not_found/)
      expect(await entryState(admin, eid), 'after moved E').toEqual(UNADMITTED)
      expect(await admittedAudit(admin, sid)).toEqual([])
    } finally {
      const { error: rsErr } = await restore()
      expect(rsErr).toBeNull()
    }

    // CONTROL: restored to the sitting's org, E admits it.
    expect((await admit(insE, eid)).error, 'E restored').toBeNull()
    expect(await entryState(admin, eid)).toMatchObject({ admitted_by: insEId })
  })

  test('OG: the entry student cannot admit, write or read the admitter columns', async () => {
    const { sid, eid } = await openSitting(insCId)
    expect(await entryState(admin, eid)).toEqual(UNADMITTED)

    // CONTROL: the student reads their own admitted_at (NULL before admit).
    const own = await student
      .from('exam_sitting_entries')
      .select('id, id_checked_at, admitted_at')
      .eq('id', eid)
    expect(own.error).toBeNull()
    expect(own.data).toEqual([{ id: eid, id_checked_at: null, admitted_at: null }])

    expect((await admit(student, eid)).error, 'student admit').toMatch(/not_staff/)

    const now = new Date().toISOString()
    const upd = await student
      .from('exam_sitting_entries')
      .update({
        admitted_at: now,
        admitted_by: studentId,
        id_checked_at: now,
        id_checked_by: studentId,
      })
      .eq('id', eid)
      .select('id')
    expect(upd.error?.message ?? '', 'student UPDATE').toMatch(/permission denied/i)
    expect(await entryState(admin, eid), 'after student writes').toEqual(UNADMITTED)
    expect(await admittedAudit(admin, sid)).toEqual([])

    for (const col of ['admitted_by', 'id_checked_by']) {
      const r = await student.from('exam_sitting_entries').select(col).eq('id', eid)
      expect(r.error?.message ?? '', `student SELECT ${col}`).toMatch(/permission denied/i)
    }

    expect((await admit(insC, eid)).error, 'C admit').toBeNull()
    const ownAfter = await student
      .from('exam_sitting_entries')
      .select('admitted_at')
      .eq('id', eid)
      .single()
    expect(ownAfter.error).toBeNull()
    expect(ownAfter.data?.admitted_at).not.toBeNull()
  })
})
