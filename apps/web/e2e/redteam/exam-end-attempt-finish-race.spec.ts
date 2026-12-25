// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: end_internal_attempt vs the student's own finish_quiz_session (Vector PI, #1778)
 *
 * PI: the student finishes the running attempt while the invigilator ends it (misconduct or
 * technical), fired in parallel. Expected per round: exactly one call wins; the row is either
 * graded (score/passed set, end_reason/voided_at NULL) or ended (end_reason + voided_at set,
 * score/passed NULL), never both; exactly one terminal audit row (`internal_exam.completed` or
 * `internal_exam.attempt_ended`); the code is voided iff the end won as technical.
 * CONTROL: an unraced finish grades (score 0, passed false); an unraced end voids with reason.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; end text carries MARKER. afterEach soft-deletes
 * sessions, then cleanupSittingFixtures.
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
const USER = 'redteam-endrace'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU = { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` }
const TERMINAL = ['internal_exam.completed', 'internal_exam.expired', 'internal_exam.attempt_ended']
const ROUNDS: ReadonlyArray<'misconduct' | 'technical'> = [
  'misconduct',
  'technical',
  'misconduct',
  'technical',
]

type Attempt = { sessionId: string; codeId: string }

async function sessionOf(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('ended_at, voided_at, end_reason, end_reason_text, score_percentage, passed')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data
}

async function codeVoidReason(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('internal_exam_codes')
    .select('voided_at, void_reason')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`code ${id}: ${error?.message}`)
  return data
}

async function terminalAudits(admin: Admin, sessionId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('event_type')
    .eq('resource_id', sessionId)
    .in('event_type', TERMINAL)
  if (error) throw new Error(`audit ${sessionId}: ${error.message}`)
  return (data ?? []).map((r) => r.event_type as string)
}

test.describe('Red Team: end_internal_attempt races the student finish (PI)', () => {
  test.setTimeout(240_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let orgId: string
  let ins: SupabaseClient
  let insId: string
  let stu: SupabaseClient
  let stuId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function attempt(): Promise<Attempt> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: stuId, subjectId })
    const st = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(st.error, 'start').toBeNull()
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: stuId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [] },
        total_questions: 0,
        time_limit_seconds: 600,
        started_at: new Date(Date.now() - 60_000).toISOString(),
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
        student_id: stuId,
        subject_id: subjectId,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        consumed_at: new Date().toISOString(),
        consumed_session_id: sessionId,
      })
      .select('id')
      .single()
    if (c.error || !c.data) throw new Error(`code: ${c.error?.message}`)
    return { sessionId, codeId: c.data.id as string }
  }

  function finish(sessionId: string) {
    return stu.rpc('finish_quiz_session', {
      p_session_id: sessionId,
      p_device_id: crypto.randomUUID(),
    })
  }

  function end(sessionId: string, reason: string) {
    return ins.rpc('end_internal_attempt', {
      p_session_id: sessionId,
      p_reason: reason,
      p_text: `${MARKER} race`,
    })
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    stuId = await upsertUser(admin, STU.email, STU.password, orgId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    stu = await createAuthenticatedClient(STU.email, STU.password)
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

  test('PI: finish and end race — one winner, graded XOR ended, one terminal audit row', async () => {
    // CONTROL: unraced finish grades the attempt.
    const g = await attempt()
    expect((await finish(g.sessionId)).error).toBeNull()
    const graded = await sessionOf(admin, g.sessionId)
    expect(graded).toMatchObject({
      voided_at: null,
      end_reason: null,
      passed: false,
    })
    expect(graded.score_percentage).not.toBeNull()
    expect(Number(graded.score_percentage)).toBe(0)
    expect(await terminalAudits(admin, g.sessionId)).toEqual(['internal_exam.completed'])

    // CONTROL: unraced end voids the attempt with its reason.
    const e = await attempt()
    expect((await end(e.sessionId, 'misconduct')).error).toBeNull()
    expect(await sessionOf(admin, e.sessionId)).toMatchObject({
      end_reason: 'misconduct',
      score_percentage: null,
      passed: null,
    })
    expect(await terminalAudits(admin, e.sessionId)).toEqual(['internal_exam.attempt_ended'])

    for (const reason of ROUNDS) {
      const at = await attempt()
      const before = await sessionOf(admin, at.sessionId)
      expect(before).toMatchObject({ ended_at: null, voided_at: null, end_reason: null })
      const [f, x] = await Promise.all([finish(at.sessionId), end(at.sessionId, reason)])
      const after = await sessionOf(admin, at.sessionId)
      const audits = await terminalAudits(admin, at.sessionId)
      const code = await codeVoidReason(admin, at.codeId)
      expect(after.ended_at, reason).not.toBeNull()
      expect(audits, reason).toHaveLength(1)
      if (after.end_reason === null) {
        expect(x.error?.message, reason).toBe('attempt_not_running')
        expect(after).toMatchObject({ voided_at: null, end_reason_text: null, passed: false })
        expect(after.score_percentage, reason).not.toBeNull()
        expect(Number(after.score_percentage)).toBe(0)
        expect(audits).toEqual(['internal_exam.completed'])
        expect(code.voided_at).toBeNull()
      } else {
        expect(x.error, reason).toBeNull()
        expect(after).toMatchObject({ end_reason: reason, score_percentage: null, passed: null })
        expect(after.voided_at).not.toBeNull()
        expect(audits).toEqual(['internal_exam.attempt_ended'])
        expect(code.void_reason).toBe(reason === 'technical' ? 'attempt_ended_technical' : null)
        // finish on an ended row takes its replay branch: no error, no grade.
        expect(f.error, reason).toBeNull()
      }
    }
  })
})
