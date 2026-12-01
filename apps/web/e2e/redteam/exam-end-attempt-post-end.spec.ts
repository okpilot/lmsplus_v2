/**
 * Red Team Spec: end_internal_attempt deadline gate + misconduct-ended attempt tamper (Vectors PF, PG, #1778)
 *
 * PF: invigilator erases a timed-out attempt by ending it as technical (code voided = retake).
 * Expected: technical past `private.session_deadline` → `attempt_not_running`; session, code, audit
 * unchanged. CONTROL: same session with `extra_seconds` 1800 (deadline in the future) → technical
 * succeeds. A second overdue attempt: instructor misconduct → `attempt_not_running`, row and audit
 * unchanged; CONTROL: admin misconduct succeeds, code stays unvoided.
 *
 * PG: misconduct leaves the consumed code UNVOIDED. Owner after the end: PostgREST UPDATE of
 * end_reason / end_reason_text → 42501; re-redeem the same code → `code_already_used`; no new
 * session; another student reads 0 rows of the session. CONTROL: owner reads own end_reason_text.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; end text carries MARKER. afterEach soft-deletes
 * sessions, then cleanupSittingFixtures (per-step accumulator).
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
import { E2E_REDTEAM_NOTE_MARKER } from './helpers/seed-markers'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const USER = 'redteam-endpost'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU_A = { email: `${USER}-a@lmsplus.local`, password: `${USER}-a-2026!` }
const STU_B = { email: `${USER}-b@lmsplus.local`, password: `${USER}-b-2026!` }
const STU_C = { email: `${USER}-c@lmsplus.local`, password: `${USER}-c-2026!` }
const STU_D = { email: `${USER}-d@lmsplus.local`, password: `${USER}-d-2026!` }

type Attempt = { sid: string; sessionId: string; codeId: string; code: string; subjectId: string }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { error } = await client.rpc(fn, args)
  return error ? { message: error.message, code: error.code } : null
}

function endArgs(sessionId: string, reason: string, text: string) {
  return { p_session_id: sessionId, p_reason: reason, p_text: `${MARKER} ${text}` }
}

async function sessionOf(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('ended_at, voided_at, end_reason, end_reason_text, correct_count, extra_seconds')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data
}

async function codeOf(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('internal_exam_codes')
    .select('consumed_at, consumed_session_id, voided_at, voided_by, void_reason')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`code ${id}: ${error?.message}`)
  return data
}

async function endedAudits(admin: Admin, sessionId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id, metadata')
    .eq('event_type', 'internal_exam.attempt_ended')
    .eq('resource_id', sessionId)
  if (error) throw new Error(`audit ${sessionId}: ${error.message}`)
  return data ?? []
}

test.describe('Red Team: end_internal_attempt deadline gate and post-end tamper (PF, PG)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let orgId: string
  let ins: SupabaseClient
  let insId: string
  let stuA: string
  let stuB: string
  let stuC: string
  let stuCClient: SupabaseClient
  let stuDClient: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function attempt(studentId: string, startedAgoMs: number): Promise<Attempt> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: studentId, subjectId })
    expect(await call(egmontAdmin, 'start_exam_sitting', { p_sitting_id: sid }), 'start').toBeNull()
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [] },
        total_questions: 0,
        time_limit_seconds: 600,
        started_at: new Date(Date.now() - startedAgoMs).toISOString(),
      })
      .select('id')
      .single()
    if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
    const sessionId = s.data.id as string
    sessionIds.push(sessionId)
    const code = randomCode()
    const c = await admin
      .from('internal_exam_codes')
      .insert({
        code,
        organization_id: orgId,
        issued_by: egmontAdminId,
        sitting_entry_id: eid,
        student_id: studentId,
        subject_id: subjectId,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        consumed_at: new Date().toISOString(),
        consumed_session_id: sessionId,
      })
      .select('id')
      .single()
    if (c.error || !c.data) throw new Error(`code: ${c.error?.message}`)
    return { sid, sessionId, codeId: c.data.id as string, code, subjectId }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    stuA = await upsertUser(admin, STU_A.email, STU_A.password, orgId)
    stuB = await upsertUser(admin, STU_B.email, STU_B.password, orgId)
    stuC = await upsertUser(admin, STU_C.email, STU_C.password, orgId)
    await upsertUser(admin, STU_D.email, STU_D.password, orgId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    stuCClient = await createAuthenticatedClient(STU_C.email, STU_C.password)
    stuDClient = await createAuthenticatedClient(STU_D.email, STU_D.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const sess = sessionIds.splice(0)
    try {
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', sess)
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

  test('PF: technical end is refused past the deadline; extension or misconduct still ends it', async () => {
    const overdue = await attempt(stuA, 20 * 60_000)
    const sBefore = await sessionOf(admin, overdue.sessionId)
    const cBefore = await codeOf(admin, overdue.codeId)
    expect(sBefore).toMatchObject({ ended_at: null, voided_at: null, end_reason: null })
    expect(cBefore.voided_at).toBeNull()

    for (const client of [ins, egmontAdmin]) {
      const err = await call(
        client,
        'end_internal_attempt',
        endArgs(overdue.sessionId, 'technical', 'late'),
      )
      expect(err?.message).toBe('attempt_not_running')
    }
    expect(await sessionOf(admin, overdue.sessionId)).toEqual(sBefore)
    expect(await codeOf(admin, overdue.codeId)).toEqual(cBefore)
    expect(await endedAudits(admin, overdue.sessionId)).toEqual([])

    // CONTROL: deadline pushed past now → the same technical end succeeds.
    const ext = await admin
      .from('quiz_sessions')
      .update({ extra_seconds: 1800 })
      .eq('id', overdue.sessionId)
      .select('id')
    expect(ext.error).toBeNull()
    expect(ext.data).toHaveLength(1)
    expect(
      await call(ins, 'end_internal_attempt', endArgs(overdue.sessionId, 'technical', 'extended')),
    ).toBeNull()
    expect(await sessionOf(admin, overdue.sessionId)).toMatchObject({
      end_reason: 'technical',
      end_reason_text: `${MARKER} extended`,
      correct_count: 0,
    })
    expect(await codeOf(admin, overdue.codeId)).toMatchObject({
      voided_by: insId,
      void_reason: 'attempt_ended_technical',
    })

    // Past the deadline only an admin ends as misconduct; the invigilating instructor is refused.
    const late = await attempt(stuB, 20 * 60_000)
    const lateBefore = await sessionOf(admin, late.sessionId)
    expect(lateBefore).toMatchObject({ ended_at: null, voided_at: null, end_reason: null })
    const insErr = await call(
      ins,
      'end_internal_attempt',
      endArgs(late.sessionId, 'misconduct', 'late'),
    )
    expect(insErr?.message).toBe('attempt_not_running')
    expect(await sessionOf(admin, late.sessionId)).toEqual(lateBefore)
    expect(await endedAudits(admin, late.sessionId)).toEqual([])

    // CONTROL: the admin's misconduct end on the same overdue attempt succeeds; code stays unvoided.
    expect(
      await call(
        egmontAdmin,
        'end_internal_attempt',
        endArgs(late.sessionId, 'misconduct', 'late'),
      ),
    ).toBeNull()
    const lateAfter = await sessionOf(admin, late.sessionId)
    expect(lateAfter.voided_at).not.toBeNull()
    expect(lateAfter.end_reason).toBe('misconduct')
    expect((await codeOf(admin, late.codeId)).voided_at).toBeNull()
    expect((await endedAudits(admin, late.sessionId)).map((r) => r.actor_id)).toEqual([
      egmontAdminId,
    ])
  })

  test('PG: misconduct-ended attempt — owner cannot rewrite the reason or re-redeem the code', async () => {
    const at = await attempt(stuC, 60_000)
    expect(
      await call(ins, 'end_internal_attempt', endArgs(at.sessionId, 'misconduct', 'phone')),
    ).toBeNull()
    const sBefore = await sessionOf(admin, at.sessionId)
    const cBefore = await codeOf(admin, at.codeId)
    expect(sBefore).toMatchObject({ end_reason: 'misconduct', end_reason_text: `${MARKER} phone` })
    expect(cBefore).toMatchObject({ consumed_session_id: at.sessionId, voided_at: null })

    // CONTROL: the owner reads their own end reason and text.
    const own = await stuCClient
      .from('quiz_sessions')
      .select('id, end_reason, end_reason_text')
      .eq('id', at.sessionId)
    expect(own.error).toBeNull()
    expect(own.data).toEqual([
      { id: at.sessionId, end_reason: 'misconduct', end_reason_text: `${MARKER} phone` },
    ])

    const other = await stuDClient
      .from('quiz_sessions')
      .select('id, end_reason_text')
      .eq('id', at.sessionId)
    expect(other.error).toBeNull()
    expect(other.data).toEqual([])

    for (const patch of [
      { end_reason: 'technical' },
      { end_reason_text: 'rewritten' },
      { end_reason: null, end_reason_text: null },
    ]) {
      const u = await stuCClient.from('quiz_sessions').update(patch).eq('id', at.sessionId)
      expect(u.error?.code, JSON.stringify(patch)).toBe('42501')
    }

    const redeem = await call(stuCClient, 'start_internal_exam_session', {
      p_code: at.code,
      p_declaration_version: null,
    })
    expect(redeem?.message).toBe('code_already_used')

    expect(await sessionOf(admin, at.sessionId)).toEqual(sBefore)
    expect(await codeOf(admin, at.codeId)).toEqual(cBefore)
    const { count, error } = await admin
      .from('quiz_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', stuC)
      .eq('subject_id', at.subjectId)
    expect(error).toBeNull()
    expect(count).toBe(1)
  })
})
