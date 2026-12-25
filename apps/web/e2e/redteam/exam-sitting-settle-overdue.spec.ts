// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: staff-read settle of overdue internal-exam attempts (Vectors QM, QN, #1939)
 *
 * Surface: get_invigilation_sitting → private.settle_overdue_internal_attempts (mig 20261204000200)
 * ends and grades a sitting's open, unvoided, undeleted attempts past private.session_deadline.
 *
 * QM (mass-assignment): the owner of an abandoned overdue attempt writes deleted_at /
 *   time_limit_seconds / started_at over PostgREST to drop out of the settle filter.
 *   Expected: no row changes; the invigilator read settles it (`internal_exam.expired`, automatic).
 *   CONTROL: a sibling attempt soft-deleted by service role stays unsettled after the same read.
 *
 * QN (race): an invigilator read lands inside the 30 s grace past the time limit.
 *   Expected: the in-grace attempt stays open, no audit row.
 *   CONTROL: a sibling attempt past the grace in the same sitting is settled by the same read.
 *
 * Status: Expected to PASS.
 * Hermetic: sessions carry `config.e2e_marker` = E2E_REDTEAM_SETTLE_MARKER; afterEach soft-deletes
 * them, then cleanupSittingFixtures.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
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
import { E2E_REDTEAM_SETTLE_MARKER } from './helpers/seed-markers'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_SETTLE_MARKER
const USER = 'redteam-settle'
const LIMIT_S = 600
const GRACE_S = 30
const cred = (k: string) => ({
  email: `${USER}-${k}@lmsplus.local`,
  password: `${USER}-${k}-2026!`,
})
const INS = cred('i')
const STU = { a: cred('a'), b: cred('b'), c: cred('c'), d: cred('d') }

async function sessionOf(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select(
      'ended_at, voided_at, deleted_at, started_at, time_limit_seconds, score_percentage, passed',
    )
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data
}

async function expiredAudits(admin: Admin, sessionId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id, metadata')
    .eq('event_type', 'internal_exam.expired')
    .eq('resource_type', 'quiz_session')
    .eq('resource_id', sessionId)
  if (error) throw new Error(`audit ${sessionId}: ${error.message}`)
  return data ?? []
}

test.describe('Red Team: staff-read settle of overdue internal-exam attempts (QM, QN)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let orgId: string
  let ins: SupabaseClient
  let insId: string
  const ids: Record<keyof typeof STU, string> = { a: '', b: '', c: '', d: '' }
  let stuA: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function sitting(): Promise<{ sid: string; subjectId: string }> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    const { error } = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(error).toBeNull()
    return { sid, subjectId }
  }

  async function attempt(
    sit: { sid: string; subjectId: string },
    studentId: string,
    startedAgoS: number,
  ): Promise<string> {
    const eid = await insertEntry(admin, {
      orgId,
      sittingId: sit.sid,
      userId: studentId,
      subjectId: sit.subjectId,
    })
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        subject_id: sit.subjectId,
        config: { pass_mark: 75, question_ids: [], e2e_marker: MARKER },
        total_questions: 0,
        time_limit_seconds: LIMIT_S,
        started_at: new Date(Date.now() - startedAgoS * 1000).toISOString(),
      })
      .select('id')
      .single()
    if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
    const sessionId = s.data.id as string
    sessionIds.push(sessionId)
    const c = await admin
      .from('internal_exam_codes')
      .insert({
        code: randomCode(),
        organization_id: orgId,
        issued_by: egmontAdminId,
        sitting_entry_id: eid,
        student_id: studentId,
        subject_id: sit.subjectId,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        consumed_at: new Date().toISOString(),
        consumed_session_id: sessionId,
      })
      .select('id')
      .single()
    if (c.error || !c.data) throw new Error(`code: ${c.error?.message}`)
    return sessionId
  }

  async function invigilatorRead(sid: string, expected: { running: number; finished: number }) {
    const { data, error } = await ins.rpc('get_invigilation_sitting', { p_sitting_id: sid })
    expect(error).toBeNull()
    const rows = (data ?? []) as { sitting_id: string; running: number; finished: number }[]
    expect(rows).toHaveLength(1)
    expect(rows[0]?.sitting_id).toBe(sid)
    expect(rows[0]?.running).toBe(expected.running)
    expect(rows[0]?.finished).toBe(expected.finished)
  }

  function expectSettled(audits: { actor_id: string; metadata: unknown }[], studentId: string) {
    expect(audits).toHaveLength(1)
    expect(audits[0]?.actor_id).toBe(studentId)
    expect(audits[0]?.metadata).toMatchObject({
      automatic: true,
      reason: 'overdue_zero_answers',
      answered_count: 0,
      passed: false,
      score: 0,
      correct_count: 0,
      total_questions: 0,
    })
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    for (const k of Object.keys(STU) as (keyof typeof STU)[]) {
      ids[k] = await upsertUser(admin, STU[k].email, STU[k].password, orgId)
    }
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    stuA = await createAuthenticatedClient(STU.a.email, STU.a.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const sess = sessionIds.splice(0)
    try {
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', sess)
        .eq('config->>e2e_marker', MARKER)
        .is('deleted_at', null)
        .select('id')
      if (error) errors.push(`sessions: ${error.message}`)
      else if (data && data.length > 0) console.log(`cleanup sessions: ${data.length} row(s)`)
    } catch (e) {
      errors.push(`sessions: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('QM: the owner cannot write their overdue attempt out of the settle', async () => {
    const sit = await sitting()
    const victim = await attempt(sit, ids.a, LIMIT_S + 300)
    const sibling = await attempt(sit, ids.b, LIMIT_S + 300)
    const before = await sessionOf(admin, victim)
    expect(before).toMatchObject({ ended_at: null, voided_at: null, deleted_at: null })

    const own = await stuA.from('quiz_sessions').select('id').eq('id', victim)
    expect(own.error).toBeNull()
    expect(own.data).toEqual([{ id: victim }])

    for (const patch of [
      { deleted_at: new Date().toISOString() },
      { time_limit_seconds: null },
      { started_at: new Date().toISOString() },
      { time_limit_seconds: 86_400, started_at: new Date().toISOString() },
    ]) {
      const u = await stuA.from('quiz_sessions').update(patch).eq('id', victim).select('id')
      if (u.error) expect(u.error.code, JSON.stringify(patch)).toBe('42501')
      else expect(u.data, JSON.stringify(patch)).toEqual([])
    }
    expect(await sessionOf(admin, victim)).toEqual(before)

    // CONTROL: the dodge field, written by service role on the sibling, keeps it out of the settle.
    const del = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', sibling)
      .select('id')
    expect(del.error).toBeNull()
    expect(del.data).toHaveLength(1)

    await invigilatorRead(sit.sid, { running: 0, finished: 1 })

    const after = await sessionOf(admin, victim)
    expect(after.ended_at).not.toBeNull()
    expect(after.voided_at).toBeNull()
    expect(after.score_percentage).not.toBeNull()
    expect(Number(after.score_percentage)).toBe(0)
    expect(after.passed).toBe(false)
    expectSettled(await expiredAudits(admin, victim), ids.a)

    expect((await sessionOf(admin, sibling)).ended_at).toBeNull()
    expect(await expiredAudits(admin, sibling)).toEqual([])
  })

  test('QN: a staff read inside the grace window does not end the attempt', async () => {
    const sit = await sitting()
    const pastGrace = await attempt(sit, ids.d, LIMIT_S + GRACE_S + 90)
    const inGrace = await attempt(sit, ids.c, LIMIT_S + 5)
    const before = await sessionOf(admin, inGrace)
    expect(before).toMatchObject({ ended_at: null, voided_at: null, deleted_at: null })

    await invigilatorRead(sit.sid, { running: 1, finished: 1 })

    expect(await sessionOf(admin, inGrace)).toEqual(before)
    expect(await expiredAudits(admin, inGrace)).toEqual([])

    // CONTROL: the past-grace sibling in the same sitting is settled by the same read.
    const settled = await sessionOf(admin, pastGrace)
    expect(settled.ended_at).not.toBeNull()
    expect(settled.score_percentage).not.toBeNull()
    expect(Number(settled.score_percentage)).toBe(0)
    expectSettled(await expiredAudits(admin, pastGrace), ids.d)
  })
})
