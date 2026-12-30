// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: exam sitting RPC scope (Vectors MI, MJ, #1777)
 *
 * MI: a cross-org admin calls every public sitting RPC against an egmont sitting, and
 * create_exam_sitting with an egmont invigilator and add_exam_sitting_candidates with an egmont
 * student. Expected: `sitting_not_found` / `invigilator_not_found` / `student_not_found`; the egmont
 * sitting and its candidate are unchanged; list_exam_sittings omits the egmont sitting.
 * CONTROL: the cross-org admin's own sitting is listed; the egmont admin reads the egmont summary.
 *
 * MJ: a student, an instructor and a soft-deleted admin holding a live JWT call every public sitting
 * RPC. Expected: `not_admin`, and `not_authenticated` for the soft-deleted admin. CONTROL: the egmont admin's summary call succeeds.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; afterAll soft-deletes the tracked ones (cleanupSittingFixtures).
 * The throwaway soft-deleted admin stays soft-deleted.
 */

import { expect, test } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import { skipIfSeededDayEnded, skipNearUtcRollover } from '../helpers/utc-rollover'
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
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  createCrossOrgUser,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
  seedRedTeamInstructor,
  seedRedTeamStudent,
  seedRedTeamUsers,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>
type Call = { fn: string; args: Record<string, unknown> }

const SOFTDEL_ADMIN_EMAIL = 'redteam-sit-softdel-admin@lmsplus.local'
const SOFTDEL_ADMIN_PASSWORD = 'redteam-sit-softdel-admin-2026!'
const SOFTDEL_INSTRUCTOR_EMAIL = 'redteam-sit-softdel-instructor@lmsplus.local'
const SOFTDEL_INSTRUCTOR_PASSWORD = 'redteam-sit-softdel-instructor-2026!'
const INSTRUCTOR_B_EMAIL = 'redteam-sit-instructor-b@lmsplus.local'
const INSTRUCTOR_B_PASSWORD = 'redteam-sit-instructor-b-2026!'
const ZERO = '00000000-0000-0000-0000-000000000000'
const STAFF_WRITE_FNS = ['start_exam_sitting', 'close_exam_sitting']

function sittingCalls(sittingId: string, userId: string): Call[] {
  const s = { p_sitting_id: sittingId }
  return [
    { fn: 'update_exam_sitting', args: { ...s, p_mode: 'in_person' } },
    { fn: 'start_exam_sitting', args: s },
    { fn: 'close_exam_sitting', args: s },
    { fn: 'cancel_exam_sitting', args: s },
    { fn: 'add_exam_sitting_candidates', args: { ...s, p_user_ids: [userId] } },
    { fn: 'remove_exam_sitting_candidates', args: { ...s, p_user_ids: [userId] } },
    { fn: 'remove_exam_sitting_entries', args: { ...s, p_entry_ids: [ZERO] } },
    { fn: 'get_exam_sitting_summary', args: s },
    { fn: 'get_pending_removal_notices', args: s },
    { fn: 'list_exam_sitting_people', args: s },
    { fn: 'get_exam_sitting_group_add_counts', args: { ...s, p_group_id: ZERO } },
    { fn: 'get_exam_sitting_same_day_people', args: s },
    { fn: 'record_exam_sitting_notice', args: { ...s, p_kind: 'changed', p_code_ids: [ZERO] } },
  ]
}

// The 2 staff-gated readers; never merged into sittingCalls (staff-gated, not admin-only).
function staffReadCalls(sittingId: string): Call[] {
  const s = { p_sitting_id: sittingId }
  return [
    { fn: 'get_invigilation_sitting', args: s },
    { fn: 'list_invigilation_roster', args: { ...s, p_limit: 50, p_offset: 0 } },
  ]
}

// The 7 admin-guard sitting RPCs absent from sittingCalls + the 2 inline MJ calls: 20 admin-guard RPCs in total (start/close are staff, see the MJ staff-writes test).
function mjExtraAdminCalls(sittingId: string, userId: string): Call[] {
  const s = { p_sitting_id: sittingId }
  return [
    { fn: 'add_exam_sitting_entries', args: { ...s, p_user_ids: [userId], p_subject_ids: [ZERO] } },
    { fn: 'issue_sitting_exam_codes', args: { ...s, p_user_ids: [userId], p_entry_ids: null } },
    { fn: 'get_exam_sitting_issue_preview', args: { ...s, p_user_ids: [userId] } },
    { fn: 'get_exam_sitting_subject_eligibility', args: { ...s, p_user_ids: [userId] } },
    { fn: 'list_exam_sitting_roster', args: s },
    { fn: 'list_exam_sitting_removed_entries', args: s },
    { fn: 'void_sitting_code', args: { ...s, p_code_id: ZERO, p_reason: 'redteam' } },
  ]
}

async function listMyIds(client: SupabaseClient, scope: string): Promise<string[]> {
  const PAGE = 100
  const ids: string[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await client.rpc('list_my_invigilation_sittings', {
      p_scope: scope,
      p_limit: PAGE,
      p_offset: offset,
    })
    expect(error?.message ?? null, `list_my ${scope}`).toBeNull()
    expect(Array.isArray(data), `list_my ${scope}: array`).toBe(true)
    const page = (data as unknown[]).map((r) => {
      const id = (r as { sitting_id?: unknown } | null)?.sitting_id
      expect(typeof id, `list_my ${scope}: sitting_id`).toBe('string')
      return id as string
    })
    ids.push(...page)
    if (page.length < PAGE) return ids
  }
}

async function sittingState(admin: Admin, sittingId: string) {
  const { data, error } = await admin
    .from('exam_sittings')
    .select('mode, status, deleted_at, started_at')
    .eq('id', sittingId)
    .single()
  if (error || !data) throw new Error(`exam_sittings read: ${error?.message}`)
  const { count, error: cErr } = await admin
    .from('exam_sitting_candidates')
    .select('id', { count: 'exact', head: true })
    .eq('sitting_id', sittingId)
    .is('deleted_at', null)
  if (cErr) throw new Error(`candidates count: ${cErr.message}`)
  return { ...data, candidates: count ?? 0 }
}

test.describe('Red Team: exam sitting RPC scope (MI, MJ)', () => {
  let admin: Admin
  let egmontAdmin: SupabaseClient
  let crossAdmin: SupabaseClient
  let student: SupabaseClient
  let instructor: SupabaseClient
  let softDelAdmin: SupabaseClient
  let softDelInstructor: SupabaseClient
  let instructorA: SupabaseClient
  let instructorB: SupabaseClient
  let anon: SupabaseClient
  let instructorSittingId: string
  let instructorEntryId: string
  let victimName: string
  let egmontAdminId: string
  let victimId: string
  let crossAdminId: string
  let sittingId: string
  let crossSittingId: string
  let seededAt: Date
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  test.beforeEach(() => {
    skipNearUtcRollover()
    skipIfSeededDayEnded(seededAt)
  })

  test.beforeAll(async () => {
    admin = getAdminClient()
    await seedRedTeamUsers()
    const a = await seedRedTeamAdmin()
    const v = await seedRedTeamStudent()
    const ins = await seedRedTeamInstructor()
    const cross = await seedCrossOrgAdmin()
    await createCrossOrgUser()
    egmontAdminId = a.adminUserId
    victimId = v.victimUserId
    crossAdminId = cross.adminUserId
    track.adminId = egmontAdminId

    const softId = await upsertUser(
      admin,
      SOFTDEL_ADMIN_EMAIL,
      SOFTDEL_ADMIN_PASSWORD,
      a.orgId,
      'admin',
    )
    const { error: liveErr } = await admin
      .from('users')
      .update({ deleted_at: null })
      .eq('id', softId)
    if (liveErr) throw new Error(`softdel admin revive: ${liveErr.message}`)
    softDelAdmin = await createAuthenticatedClient(SOFTDEL_ADMIN_EMAIL, SOFTDEL_ADMIN_PASSWORD)
    const { data: del, error: delErr } = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', softId)
      .select('id')
    if (delErr || !del?.length) throw new Error(`softdel admin: ${delErr?.message ?? '0 rows'}`)

    const softInsId = await upsertUser(
      admin,
      SOFTDEL_INSTRUCTOR_EMAIL,
      SOFTDEL_INSTRUCTOR_PASSWORD,
      a.orgId,
      'instructor',
    )
    const { error: insLiveErr } = await admin
      .from('users')
      .update({ deleted_at: null })
      .eq('id', softInsId)
    if (insLiveErr) throw new Error(`softdel instructor revive: ${insLiveErr.message}`)
    softDelInstructor = await createAuthenticatedClient(
      SOFTDEL_INSTRUCTOR_EMAIL,
      SOFTDEL_INSTRUCTOR_PASSWORD,
    )
    const { data: insDel, error: insDelErr } = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', softInsId)
      .select('id')
    if (insDelErr || !insDel?.length) {
      throw new Error(`softdel instructor: ${insDelErr?.message ?? '0 rows'}`)
    }
    await upsertUser(admin, INSTRUCTOR_B_EMAIL, INSTRUCTOR_B_PASSWORD, a.orgId, 'instructor')
    instructorB = await createAuthenticatedClient(INSTRUCTOR_B_EMAIL, INSTRUCTOR_B_PASSWORD)
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!anonKey) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')
    anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321', anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    crossAdmin = await createAuthenticatedClient(cross.email, cross.password)
    student = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
    instructor = await createAuthenticatedClient(ins.email, ins.password)
    instructorA = instructor

    sittingId = await createSittingRpc(egmontAdmin, egmontAdminId)
    seededAt = new Date()
    track.sittingIds.push(sittingId)
    const { data: added, error: addErr } = await egmontAdmin.rpc('add_exam_sitting_candidates', {
      p_sitting_id: sittingId,
      p_user_ids: [victimId],
    })
    if (addErr) throw new Error(`add candidates: ${addErr.message}`)
    expect(added).toEqual([{ added: 1, skipped_existing: 0, skipped_deactivated: 0 }])
    instructorSittingId = await createSittingRpc(egmontAdmin, ins.instructorUserId)
    track.sittingIds.push(instructorSittingId)
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    instructorEntryId = await insertEntry(admin, {
      orgId: a.orgId,
      sittingId: instructorSittingId,
      userId: victimId,
      subjectId,
    })
    const { data: victimRow, error: victimErr } = await admin
      .from('users')
      .select('full_name')
      .eq('id', victimId)
      .single()
    if (victimErr || typeof victimRow?.full_name !== 'string')
      throw new Error(`victim name: ${victimErr?.message}`)
    victimName = victimRow.full_name
    crossSittingId = await createSittingRpc(crossAdmin, crossAdminId)
    track.sittingIds.push(crossSittingId)
  })

  test.afterAll(async () => {
    await cleanupSittingFixtures(admin, track)
  })

  test('MI: a cross-org admin cannot read or write an egmont sitting', async () => {
    const before = await sittingState(admin, sittingId)
    expect(before).toMatchObject({ mode: 'remote', status: 'scheduled', candidates: 1 })

    for (const c of sittingCalls(sittingId, victimId)) {
      const { error } = await crossAdmin.rpc(c.fn, c.args)
      expect(error?.message ?? `${c.fn}: no error`, c.fn).toMatch(/sitting_not_found/)
    }
    for (const c of staffReadCalls(sittingId)) {
      const { error } = await crossAdmin.rpc(c.fn, c.args)
      expect(error?.message ?? `${c.fn}: no error`, c.fn).toMatch(/sitting_not_found/)
    }
    for (const scope of ['today', 'upcoming', 'past']) {
      expect(await listMyIds(crossAdmin, scope), `list_my ${scope}`).not.toContain(sittingId)
    }
    const inv = await crossAdmin.rpc('create_exam_sitting', {
      p_scheduled_at: new Date().toISOString(),
      p_mode: 'remote',
      p_invigilator_id: egmontAdminId,
    })
    expect(inv.error?.message ?? '').toMatch(/invigilator_not_found/)
    const stu = await crossAdmin.rpc('add_exam_sitting_candidates', {
      p_sitting_id: crossSittingId,
      p_user_ids: [victimId],
    })
    expect(stu.error?.message ?? '').toMatch(/student_not_found/)

    const { data: listed, error: listErr } = await crossAdmin.rpc('list_exam_sittings', {
      p_scope: 'upcoming',
      p_limit: 200,
    })
    expect(listErr).toBeNull()
    const ids = ((listed ?? []) as { id: string }[]).map((r) => r.id)
    expect(ids).toContain(crossSittingId)
    expect(ids).not.toContain(sittingId)

    expect(await sittingState(admin, sittingId)).toEqual(before)

    const { data: summary, error: sumErr } = await egmontAdmin.rpc('get_exam_sitting_summary', {
      p_sitting_id: sittingId,
    })
    expect(sumErr).toBeNull()
    expect(summary).toHaveLength(1)
    expect(summary?.[0]).toMatchObject({ status: 'scheduled', candidates: 1, entries: 0 })
  })

  test('MJ: a student, an instructor and a soft-deleted admin are refused', async () => {
    const before = await sittingState(admin, sittingId)
    const calls: Call[] = [
      ...sittingCalls(sittingId, victimId).filter((c) => !STAFF_WRITE_FNS.includes(c.fn)),
      {
        fn: 'create_exam_sitting',
        args: {
          p_scheduled_at: new Date().toISOString(),
          p_mode: 'remote',
          p_invigilator_id: egmontAdminId,
        },
      },
      { fn: 'list_exam_sittings', args: { p_scope: 'upcoming' } },
      ...mjExtraAdminCalls(sittingId, victimId),
    ]
    expect(calls).toHaveLength(20)
    for (const [who, client, token] of [
      ['student', student, /not_admin/],
      ['instructor', instructor, /not_admin/],
      ['soft-deleted admin', softDelAdmin, /^not_authenticated$/],
    ] as const) {
      for (const c of calls) {
        const { error } = await client.rpc(c.fn, c.args)
        expect(error?.message ?? `${who} ${c.fn}: no error`, `${who} ${c.fn}`).toMatch(token)
      }
    }
    expect(await sittingState(admin, sittingId)).toEqual(before)

    const { error: ctrlErr } = await egmontAdmin.rpc('get_exam_sitting_summary', {
      p_sitting_id: sittingId,
    })
    expect(ctrlErr).toBeNull()
  })

  test('MJ: staff readers refuse a non-invigilator instructor, a soft-deleted instructor and anon', async () => {
    const calls = (id: string) => [
      ...staffReadCalls(id),
      { fn: 'list_my_invigilation_sittings', args: { p_scope: 'today', p_limit: 10, p_offset: 0 } },
    ]
    for (const c of staffReadCalls(instructorSittingId)) {
      const own = await instructorA.rpc(c.fn, c.args)
      expect(own.error?.message ?? null, `instructor A ${c.fn}`).toBeNull()
      expect(Array.isArray(own.data), `instructor A ${c.fn}: array`).toBe(true)
      const rows = own.data as Record<string, unknown>[]
      expect(rows, `instructor A ${c.fn}: one row`).toHaveLength(1)
      if (c.fn === 'get_invigilation_sitting') {
        expect(rows[0]).toMatchObject({ sitting_id: instructorSittingId, entries: 1 })
      } else {
        expect(rows[0]).toMatchObject({
          entry_id: instructorEntryId,
          user_id: victimId,
          full_name: victimName,
        })
        expect(Number(rows[0]?.total_count)).toBe(1)
      }
      const other = await instructorB.rpc(c.fn, c.args)
      expect(other.error?.message ?? `B ${c.fn}: no error`, `instructor B ${c.fn}`).toMatch(
        /sitting_not_found/,
      )
    }
    expect(await listMyIds(instructorA, 'today'), 'instructor A list_my').toContain(
      instructorSittingId,
    )
    expect(await listMyIds(instructorB, 'today'), 'instructor B list_my').not.toContain(
      instructorSittingId,
    )
    for (const c of calls(instructorSittingId)) {
      const soft = await softDelInstructor.rpc(c.fn, c.args)
      expect(soft.error?.code, `soft-deleted ${c.fn}`).toBe('sign_in_ended')
      const anonRes = await anon.rpc(c.fn, c.args)
      expect(anonRes.error?.message ?? `anon ${c.fn}: no error`, `anon ${c.fn}`).toMatch(
        /permission denied/,
      )
      const stu = await student.rpc(c.fn, c.args)
      expect(stu.error?.message ?? `student ${c.fn}: no error`, `student ${c.fn}`).toMatch(
        /not_staff/,
      )
    }
  })

  test('MJ: start and close refuse a non-invigilator instructor, a student, a soft-deleted staff and anon', async () => {
    const before = await sittingState(admin, instructorSittingId)
    const calls = STAFF_WRITE_FNS.map((fn) => ({ fn, args: { p_sitting_id: instructorSittingId } }))
    for (const c of calls) {
      const other = await instructorB.rpc(c.fn, c.args)
      expect(other.error?.message ?? `B ${c.fn}: no error`, `instructor B ${c.fn}`).toMatch(
        /sitting_not_found/,
      )
      for (const [who, client, token] of [
        ['student', student, /not_staff/],
        ['soft-deleted instructor', softDelInstructor, /^not_authenticated$/],
        ['soft-deleted admin', softDelAdmin, /^not_authenticated$/],
      ] as const) {
        const res = await client.rpc(c.fn, c.args)
        expect(res.error?.message ?? `${who} ${c.fn}: no error`, `${who} ${c.fn}`).toMatch(token)
      }
      const anonRes = await anon.rpc(c.fn, c.args)
      expect(anonRes.error?.message ?? `anon ${c.fn}: no error`, `anon ${c.fn}`).toMatch(
        /permission denied/,
      )
    }
    expect(await sittingState(admin, instructorSittingId)).toEqual(before)
    const { count, error: auditErr } = await admin
      .from('audit_events')
      .select('id', { count: 'exact', head: true })
      .eq('resource_id', instructorSittingId)
      .in('event_type', ['exam_sitting.started', 'exam_sitting.closed'])
    expect(auditErr).toBeNull()
    expect(count).toBe(0)

    const start = await instructorA.rpc('start_exam_sitting', { p_sitting_id: instructorSittingId })
    expect(start.error?.message ?? null, 'instructor A start').toBeNull()
    const startRow = (Array.isArray(start.data) ? start.data[0] : start.data) as Record<
      string,
      unknown
    >
    expect(Object.keys(startRow).sort()).toEqual([
      'codes_restamped',
      'entries_without_code',
      'invigilator_active',
      'started_at',
    ])
    expect(Number.isNaN(Date.parse(String(startRow.started_at)))).toBe(false)
    expect(startRow).toMatchObject({
      codes_restamped: 0,
      entries_without_code: 1,
      invigilator_active: true,
    })
    const close = await instructorA.rpc('close_exam_sitting', { p_sitting_id: instructorSittingId })
    expect(close.error?.message ?? null, 'instructor A close').toBeNull()
    const closeRow = (Array.isArray(close.data) ? close.data[0] : close.data) as Record<
      string,
      unknown
    >
    expect(Object.keys(closeRow).sort()).toEqual([
      'absent_count',
      'attempts_running',
      'closed_at',
      'codes_voided',
    ])
    expect(Number.isNaN(Date.parse(String(closeRow.closed_at)))).toBe(false)
    expect(closeRow).toMatchObject({ codes_voided: 0, attempts_running: 0, absent_count: 1 })
  })

  test('MJ: an invigilator instructor cannot reach other admin-only sitting RPCs on own sitting', async () => {
    const target = instructorSittingId
    const s = { p_sitting_id: target }
    const before = await sittingState(admin, target)
    for (const c of [
      { fn: 'cancel_exam_sitting', args: s },
      { fn: 'update_exam_sitting', args: { ...s, p_mode: 'in_person' } },
      { fn: 'void_sitting_code', args: { ...s, p_code_id: ZERO, p_reason: 'redteam' } },
    ]) {
      const res = await instructorA.rpc(c.fn, c.args)
      expect(res.error?.message ?? `${c.fn}: no error`, c.fn).toMatch(/not_admin/)
    }
    expect(await sittingState(admin, target)).toEqual(before)
  })
})
