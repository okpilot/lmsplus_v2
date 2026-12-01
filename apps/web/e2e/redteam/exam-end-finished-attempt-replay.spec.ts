/**
 * Red Team Spec: owner finish replay after end_finished_attempt_misconduct (Vector PS, #1778)
 *
 * Attack: the owning student replays `finish_quiz_session` and `complete_overdue_exam_session` on
 * the finished attempt an admin voided, to re-grade it and restore score/passed.
 * Expected: both replays echo the voided state (score 0, passed not true); the session row, its
 * audit rows and its student_responses are unchanged.
 * CONTROL: before the void the same replay echoes the stored score 80 / passed true.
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
const USER = 'redteam-endfin-replay'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU = { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args)
  return { data: data as Record<string, unknown> | null, err: error ? error.message : null }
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

async function auditIds(admin: Admin, sessionId: string): Promise<string[]> {
  const { data, error } = await admin
    .from('audit_events')
    .select('id')
    .eq('resource_id', sessionId)
    .order('id')
  if (error) throw new Error(`audit ${sessionId}: ${error.message}`)
  return (data ?? []).map((r) => r.id as string)
}

async function responseCount(admin: Admin, sessionId: string): Promise<number> {
  const { count, error } = await admin
    .from('student_responses')
    .select('id', { count: 'exact', head: true })
    .eq('session_id', sessionId)
  if (error) throw new Error(`responses ${sessionId}: ${error.message}`)
  return count ?? 0
}

test.describe('Red Team: owner finish replay after end_finished_attempt_misconduct (PS)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let orgId: string
  let insId: string
  let stuId: string
  let stu: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  /** Open sitting invigilated by INS holding STU's finished, passed attempt. */
  async function finishedAttempt(): Promise<string> {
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
        correct_count: 0,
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
    return sessionId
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

  test('PS: owner finish replays do not re-grade a voided finished attempt', async () => {
    const sessionId = await finishedAttempt()

    // CONTROL: before the void both replays echo the stored score.
    const preFinish = await call(stu, 'finish_quiz_session', {
      p_session_id: sessionId,
      p_device_id: null,
    })
    expect(preFinish.err).toBeNull()
    expect(preFinish.data).toMatchObject({ passed: true })
    expect(Number(preFinish.data?.score_percentage)).toBe(80)
    const preOverdue = await call(stu, 'complete_overdue_exam_session', {
      p_session_id: sessionId,
    })
    expect(preOverdue.err).toBeNull()
    expect(preOverdue.data).toMatchObject({ passed: true })
    expect(Number(preOverdue.data?.score_percentage)).toBe(80)

    expect(
      (
        await call(egmontAdmin, 'end_finished_attempt_misconduct', {
          p_session_id: sessionId,
          p_text: `${MARKER} replay`,
        })
      ).err,
    ).toBeNull()
    const voided = await sessionRow(admin, sessionId)
    expect(voided).toMatchObject({ score_percentage: null, passed: null, end_reason: 'misconduct' })
    expect(voided.voided_at).not.toBeNull()
    const audits = await auditIds(admin, sessionId)
    const responses = await responseCount(admin, sessionId)

    const finish = await call(stu, 'finish_quiz_session', {
      p_session_id: sessionId,
      p_device_id: null,
    })
    expect(finish.err).toBeNull()
    expect(Number(finish.data?.score_percentage)).toBe(0)
    expect(finish.data?.passed).not.toBe(true)
    const overdue = await call(stu, 'complete_overdue_exam_session', { p_session_id: sessionId })
    expect(overdue.err).toBeNull()
    expect(Number(overdue.data?.score_percentage)).toBe(0)
    expect(overdue.data?.passed).not.toBe(true)

    expect(await sessionRow(admin, sessionId)).toEqual(voided)
    expect(await auditIds(admin, sessionId)).toEqual(audits)
    expect(await responseCount(admin, sessionId)).toBe(responses)
  })
})
