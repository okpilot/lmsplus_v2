// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: extend_internal_attempt scope, cap race, non-running targets (Vectors QH, QI, QJ, QK, #1778)
 *
 * QH: running attempt in a sitting invigilated by C, reassigned to D. Callers: anon, the owning
 * student, same-org non-invigilator instructor B, cross-org admin, reassigned-away C, D deactivated,
 * D demoted. D with p_seconds outside {300,600,900}. Expected: anon 42501; student and
 * demoted D `not_staff`; deactivated D `not_authenticated`; B, cross admin, C `sitting_not_found`; bad seconds `invalid_input`;
 * extra_seconds 0, no time_extended audit row.
 * CONTROL: restored D +300 returns 300; extra_seconds 300; one audit row by D.
 *
 * QI: extra_seconds 1500; four parallel +300 (admin x2, D x2). Expected: one winner returning 1800,
 * losers `extension_limit`, extra_seconds 1800, one audit row.
 *
 * QJ: targets an ended attempt, a past-deadline attempt, a soft-deleted attempt, a practice session
 * carrying a consumed code. Expected: `attempt_not_running` / `sitting_not_found`; extra_seconds
 * unchanged; no audit row. CONTROL: a running attempt in the same shape takes +600.
 *
 * QK: attempt 10 s past limit + extra, inside the 30 s finish grace; the roster still lists it
 * running. Callers: admin, D. Expected: `attempt_not_running`; extra_seconds 0; no audit row.
 * CONTROL: an attempt 30 s before its deadline takes +300.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; reasons carry MARKER. afterEach restores D,
 * soft-deletes sessions, then cleanupSittingFixtures.
 */

import { expect, test } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomCode } from '../helpers/code-gen'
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
import { E2E_REDTEAM_NOTE_MARKER } from './helpers/seed-markers'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''
const USER = 'redteam-extend'
const cred = (tag: string) => ({
  email: `${USER}-${tag}@lmsplus.local`,
  password: `${USER}-${tag}-2026!`,
})
const INS_B = cred('b')
const INS_C = cred('c')
const INS_D = cred('d')
const STUDENTS = ['s1', 's2', 's3', 's4', 's5', 's6'].map(cred)
const EVENT = 'internal_exam.time_extended'

type Opts = { mode?: string; startedAgoMs?: number; endedAt?: string; deletedAt?: string }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args)
  return { data, err: error ? { message: error.message, code: error.code } : null }
}

function extArgs(sessionId: string, seconds: number, text: string) {
  return { p_session_id: sessionId, p_seconds: seconds, p_reason: `${MARKER} ${text}` }
}

async function extraOf(admin: Admin, id: string): Promise<number> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('extra_seconds')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data.extra_seconds as number
}

async function extendAudits(admin: Admin, sessionId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id, metadata')
    .eq('event_type', EVENT)
    .eq('resource_id', sessionId)
  if (error) throw new Error(`audit ${sessionId}: ${error.message}`)
  return data ?? []
}

async function setUser(admin: Admin, id: string, patch: Record<string, unknown>) {
  const { error } = await admin.from('users').update(patch).eq('id', id)
  if (error) throw new Error(`users ${id}: ${error.message}`)
}

test.describe('Red Team: extend_internal_attempt (QH, QI, QJ, QK)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let cross: SupabaseClient
  let orgId: string
  let insB: SupabaseClient
  let insC: SupabaseClient
  let insD: SupabaseClient
  let insCId: string
  let insDId: string
  let stu1: SupabaseClient
  const stuIds: string[] = []
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function attempt(invigilatorId: string, studentId: string, o: Opts = {}) {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmontAdmin, invigilatorId)
    track.sittingIds.push(sid)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: studentId, subjectId })
    expect((await call(egmontAdmin, 'start_exam_sitting', { p_sitting_id: sid })).err).toBeNull()
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: o.mode ?? 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [] },
        total_questions: 0,
        time_limit_seconds: 3600,
        started_at: new Date(Date.now() - (o.startedAgoMs ?? 60_000)).toISOString(),
        ended_at: o.endedAt ?? null,
        deleted_at: o.deletedAt ?? null,
      })
      .select('id')
      .single()
    if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
    const sessionId = s.data.id as string
    sessionIds.push(sessionId)
    const c = await admin.from('internal_exam_codes').insert({
      code: randomCode(),
      organization_id: orgId,
      issued_by: egmontAdminId,
      sitting_entry_id: eid,
      student_id: studentId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    return { sid, sessionId }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const x = await seedCrossOrgAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    for (const s of STUDENTS) stuIds.push(await upsertUser(admin, s.email, s.password, orgId))
    await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
    insCId = await upsertUser(admin, INS_C.email, INS_C.password, orgId, 'instructor')
    insDId = await upsertUser(admin, INS_D.email, INS_D.password, orgId, 'instructor')
    await setUser(admin, insDId, { deleted_at: null, role: 'instructor' })
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    cross = await createAuthenticatedClient(x.email, x.password)
    insB = await createAuthenticatedClient(INS_B.email, INS_B.password)
    insC = await createAuthenticatedClient(INS_C.email, INS_C.password)
    insD = await createAuthenticatedClient(INS_D.email, INS_D.password)
    const s1 = STUDENTS[0] as { email: string; password: string }
    stu1 = await createAuthenticatedClient(s1.email, s1.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const sess = sessionIds.splice(0)
    try {
      await setUser(admin, insDId, { deleted_at: null, role: 'instructor' })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', sess)
      .is('deleted_at', null)
      .select('id')
    if (error) errors.push(`sessions: ${error.message}`)
    else if (data && data.length > 0) console.log(`cleanup sessions: ${data.length} row(s)`)
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('QH: only the current active invigilator or an org admin can extend', async () => {
    const { sid, sessionId } = await attempt(insCId, stuIds[0] as string)
    const reassign = await call(egmontAdmin, 'update_exam_sitting', {
      p_sitting_id: sid,
      p_invigilator_id: insDId,
    })
    expect(reassign.err, 'reassign').toBeNull()
    expect(await extraOf(admin, sessionId)).toBe(0)

    const anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    expect(
      (await call(anon, 'extend_internal_attempt', extArgs(sessionId, 300, 'anon'))).err?.code,
    ).toBe('42501')
    const probes: [string, SupabaseClient, RegExp][] = [
      ['student', stu1, /not_staff/],
      ['non-invigilator B', insB, /sitting_not_found/],
      ['cross-org admin', cross, /sitting_not_found/],
      ['reassigned-away C', insC, /sitting_not_found/],
    ]
    for (const [label, client, token] of probes) {
      const r = await call(client, 'extend_internal_attempt', extArgs(sessionId, 300, label))
      expect(r.err?.message, label).toMatch(token)
    }
    for (const seconds of [0, 60, 1800, -300, 301]) {
      const r = await call(insD, 'extend_internal_attempt', extArgs(sessionId, seconds, 'bad'))
      expect(r.err?.message, `seconds ${seconds}`).toMatch(/invalid_input/)
    }
    for (const [label, patch, token] of [
      ['deactivated D', { deleted_at: new Date().toISOString() }, /^not_authenticated$/],
      ['demoted D', { deleted_at: null, role: 'student' }, /not_staff/],
    ] as const) {
      await setUser(admin, insDId, patch)
      // The restore ended the sign-in too, so D signs in again.
      if (patch.deleted_at === null)
        insD = await createAuthenticatedClient(INS_D.email, INS_D.password)
      const r = await call(insD, 'extend_internal_attempt', extArgs(sessionId, 300, label))
      expect(r.err?.message, label).toMatch(token)
    }
    expect(await extraOf(admin, sessionId)).toBe(0)
    expect(await extendAudits(admin, sessionId)).toEqual([])

    // CONTROL: restored D extends by 300.
    await setUser(admin, insDId, { deleted_at: null, role: 'instructor' })
    const ok = await call(insD, 'extend_internal_attempt', extArgs(sessionId, 300, 'D'))
    expect(ok.err).toBeNull()
    expect(ok.data).toBe(300)
    expect(await extraOf(admin, sessionId)).toBe(300)
    const audits = await extendAudits(admin, sessionId)
    expect(audits.map((r) => r.actor_id)).toEqual([insDId])
    expect(audits[0]?.metadata).toMatchObject({ added_seconds: 300, total_extra_seconds: 300 })
  })

  test('QI: concurrent extensions cannot pass the 1800 s cap', async () => {
    const { sessionId } = await attempt(insDId, stuIds[1] as string)
    const pre = await admin
      .from('quiz_sessions')
      .update({ extra_seconds: 1500 })
      .eq('id', sessionId)
      .select('id')
    expect(pre.error).toBeNull()
    expect(pre.data).toHaveLength(1)
    const callers: [SupabaseClient, string][] = [
      [egmontAdmin, egmontAdminId],
      [insD, insDId],
      [egmontAdmin, egmontAdminId],
      [insD, insDId],
    ]
    const results = await Promise.all(
      callers.map(([c], i) =>
        call(c, 'extend_internal_attempt', extArgs(sessionId, 300, `race ${i}`)),
      ),
    )
    const winners = results.flatMap((r, i) => (r.err === null ? [i] : []))
    expect(winners, JSON.stringify(results)).toHaveLength(1)
    for (const r of results) {
      if (r.err === null) expect(r.data).toBe(1800)
      else expect(r.err.message).toBe('extension_limit')
    }
    expect(await extraOf(admin, sessionId)).toBe(1800)
    const audits = await extendAudits(admin, sessionId)
    expect(audits.map((r) => r.actor_id)).toEqual([callers[winners[0] as number]?.[1]])
  })

  test('QJ: ended, past-deadline, soft-deleted and practice targets are refused', async () => {
    const past = new Date(Date.now() - 30_000).toISOString()
    const targets: [string, Opts, RegExp, number][] = [
      ['ended', { endedAt: past }, /attempt_not_running/, 2],
      ['past deadline', { startedAgoMs: 2 * 3_600_000 }, /attempt_not_running/, 3],
      ['soft-deleted', { deletedAt: past, endedAt: past }, /sitting_not_found/, 2],
      ['practice', { mode: 'quick_quiz' }, /sitting_not_found/, 4],
    ]
    for (const [label, o, token, idx] of targets) {
      const { sessionId } = await attempt(insDId, stuIds[idx] as string, o)
      const before = await extraOf(admin, sessionId)
      for (const [who, client] of [
        ['admin', egmontAdmin],
        ['D', insD],
      ] as const) {
        const r = await call(client, 'extend_internal_attempt', extArgs(sessionId, 300, label))
        expect(r.err?.message, `${label} ${who}`).toMatch(token)
      }
      expect(await extraOf(admin, sessionId), label).toBe(before)
      expect(await extendAudits(admin, sessionId), label).toEqual([])
    }

    // CONTROL: a running attempt of the same shape takes +600.
    const { sessionId } = await attempt(insDId, stuIds[5] as string)
    const ok = await call(insD, 'extend_internal_attempt', extArgs(sessionId, 600, 'control'))
    expect(ok.err).toBeNull()
    expect(ok.data).toBe(600)
    expect(await extraOf(admin, sessionId)).toBe(600)
  })

  test('QK: an attempt inside the finish grace cannot be extended', async () => {
    const LIMIT_MS = 3_600_000
    const { sid, sessionId } = await attempt(insDId, stuIds[0] as string, {
      startedAgoMs: LIMIT_MS + 10_000,
    })
    const roster = await call(insD, 'list_invigilation_roster', {
      p_sitting_id: sid,
      p_limit: 10,
      p_offset: 0,
    })
    expect(roster.err).toBeNull()
    const rows = roster.data as { session_id: string; status: string }[]
    expect(rows.find((r) => r.session_id === sessionId)?.status).toBe('running')
    for (const [who, client] of [
      ['admin', egmontAdmin],
      ['D', insD],
    ] as const) {
      const r = await call(
        client,
        'extend_internal_attempt',
        extArgs(sessionId, 300, `grace ${who}`),
      )
      expect(r.err?.message, who).toMatch(/attempt_not_running/)
    }
    expect(await extraOf(admin, sessionId)).toBe(0)
    expect(await extendAudits(admin, sessionId)).toEqual([])

    // CONTROL: 30 s before the deadline the same shape takes +300.
    const live = await attempt(insDId, stuIds[1] as string, { startedAgoMs: LIMIT_MS - 30_000 })
    const ok = await call(insD, 'extend_internal_attempt', extArgs(live.sessionId, 300, 'live'))
    expect(ok.err).toBeNull()
    expect(ok.data).toBe(300)
    expect(await extraOf(admin, live.sessionId)).toBe(300)
  })
})
