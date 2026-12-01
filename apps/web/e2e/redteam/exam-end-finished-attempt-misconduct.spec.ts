/**
 * Red Team Spec: end_finished_attempt_misconduct callers and post-void student tampering (Vectors PW, PP, #1778)
 *
 * PW: the sitting's own invigilator (instructor) and the owning student → `not_admin`; a cross-org
 * admin → `sitting_not_found`; the invigilator's sibling `end_internal_attempt` on the finished
 * attempt → `attempt_not_running`. Every refusal leaves the row and audit untouched. CONTROL: the
 * same-org admin voids it (score removed, end_reason misconduct, one audit row with was_finished, no text).
 *
 * PP: after the void the owning student cannot un-void, re-score, rewrite the reason or soft-delete
 * the voided session through PostgREST (column grant + students_update_sessions). CONTROL: the same
 * student soft-deletes a live quick_quiz session through the same `deleted_at` grant.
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
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const FN = 'end_finished_attempt_misconduct'
const USER = 'redteam-endfin'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU = { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args)
  return { data: data as unknown, err: error ? error.message : null }
}

async function sessionRow(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select(
      'ended_at, voided_at, score_percentage, passed, correct_count, end_reason, end_reason_text, deleted_at',
    )
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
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

test.describe('Red Team: end_finished_attempt_misconduct (PW, PP)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let crossAdmin: SupabaseClient
  let orgId: string
  let ins: SupabaseClient
  let insId: string
  let stuId: string
  let stu: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  /** Open sitting invigilated by INS holding STU's finished, passed attempt. */
  async function finishedAttempt() {
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    expect((await call(egmontAdmin, 'start_exam_sitting', { p_sitting_id: sid })).err).toBeNull()
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const cand = await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgId, sitting_id: sid, user_id: stuId })
    if (cand.error && cand.error.code !== '23505')
      throw new Error(`candidate: ${cand.error.message}`)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: stuId, subjectId })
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
        started_at: new Date(Date.now() - 120_000).toISOString(),
        ended_at: new Date(Date.now() - 60_000).toISOString(),
        score_percentage: 80,
        passed: true,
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
      student_id: stuId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    return { sessionId, subjectId }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    const x = await seedCrossOrgAdmin()
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    stuId = await upsertUser(admin, STU.email, STU.password, orgId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    crossAdmin = await createAuthenticatedClient(x.email, x.password)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    stu = await createAuthenticatedClient(STU.email, STU.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const sess = sessionIds.splice(0)
    try {
      const { error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', sess)
        .is('deleted_at', null)
        .select('id')
      if (error) errors.push(`sessions: ${error.message}`)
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

  test('PW: invigilator, owner and cross-org admin cannot void a finished attempt', async () => {
    const { sessionId } = await finishedAttempt()
    const before = await sessionRow(admin, sessionId)
    expect(before).toMatchObject({
      voided_at: null,
      score_percentage: 80,
      passed: true,
      end_reason: null,
    })
    const args = { p_session_id: sessionId, p_text: `${MARKER} phone` }

    for (const client of [ins, stu]) {
      const r = await call(client, FN, args)
      expect(r.err).toBe('not_admin')
      expect(r.data).toBeNull()
    }
    const cross = await call(crossAdmin, FN, args)
    expect(cross.err).toBe('sitting_not_found')
    expect(cross.data).toBeNull()
    const sibling = await call(ins, 'end_internal_attempt', {
      p_session_id: sessionId,
      p_reason: 'misconduct',
      p_text: `${MARKER} phone`,
    })
    expect(sibling.err).toBe('attempt_not_running')

    expect(await sessionRow(admin, sessionId)).toEqual(before)
    expect(await endedAudits(admin, sessionId)).toHaveLength(0)

    // CONTROL: the same-org admin voids the same attempt.
    expect((await call(egmontAdmin, FN, args)).err).toBeNull()
    const after = await sessionRow(admin, sessionId)
    expect(after).toMatchObject({
      ended_at: before.ended_at,
      score_percentage: null,
      passed: null,
      correct_count: 0,
      end_reason: 'misconduct',
      end_reason_text: `${MARKER} phone`,
    })
    expect(after.voided_at).not.toBeNull()
    const audits = await endedAudits(admin, sessionId)
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      actor_id: egmontAdminId,
      metadata: { reason: 'misconduct', was_finished: true, student_id: stuId },
    })
    expect(JSON.stringify(audits)).not.toContain(MARKER)
  })

  test('PP: owner cannot un-void, re-score, rewrite or soft-delete the voided attempt', async () => {
    const { sessionId, subjectId } = await finishedAttempt()
    expect(
      (await call(egmontAdmin, FN, { p_session_id: sessionId, p_text: `${MARKER} notes` })).err,
    ).toBeNull()
    const voided = await sessionRow(admin, sessionId)
    expect(voided.voided_at).not.toBeNull()

    const patches: Record<string, unknown>[] = [
      { voided_at: null },
      { score_percentage: 80, passed: true },
      { end_reason: null, end_reason_text: null },
      { end_reason_text: `${MARKER} rewritten` },
    ]
    for (const patch of patches) {
      const r = await stu.from('quiz_sessions').update(patch).eq('id', sessionId).select('id')
      expect(r.error?.code).toBe('42501')
      expect(r.data).toBeNull()
    }
    const del = await stu
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', sessionId)
      .select('id')
    expect(del.error).toBeNull()
    expect(del.data).toEqual([])
    expect(await sessionRow(admin, sessionId)).toEqual(voided)

    const history = await call(stu, 'list_my_internal_exam_history', {})
    expect(history.err).toBeNull()
    expect(
      (history.data as Record<string, unknown>[]).find((r) => r.id === sessionId),
    ).toMatchObject({ end_reason: 'misconduct', score_percentage: null, passed: null })

    // CONTROL: the same student's deleted_at grant does soft-delete a live practice session.
    const p = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: stuId,
        mode: 'quick_quiz',
        subject_id: subjectId,
        config: { question_ids: [] },
        total_questions: 0,
        started_at: new Date(Date.now() - 30_000).toISOString(),
      })
      .select('id')
      .single()
    if (p.error || !p.data) throw new Error(`practice: ${p.error?.message}`)
    const practiceId = p.data.id as string
    sessionIds.push(practiceId)
    const ctl = await stu
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', practiceId)
      .select('id')
    expect(ctl.error).toBeNull()
    expect(ctl.data).toEqual([{ id: practiceId }])
  })
})
