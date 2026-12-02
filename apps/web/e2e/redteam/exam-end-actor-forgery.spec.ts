/**
 * Red Team Spec: quiz_sessions.end_actor forgery (Vector PV, #1778)
 *
 * PV: after an attempt is ended, the ending invigilator, the owning student and a same-org admin
 * cannot rewrite `end_actor` through PostgREST (no column UPDATE grant), and neither end RPC can be
 * replayed to flip the recorded actor (`attempt_voided` / `attempt_not_running`). Row unchanged.
 * CONTROL: end_internal_attempt by the invigilator records `invigilator`; end_finished_attempt_misconduct
 * by the admin records `admin`; service role rewrites `end_actor` (column writable absent the grant guard).
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; end text carries MARKER. afterEach soft-deletes
 * sessions, then cleanupSittingFixtures (code-style.md "Dependent cleanup steps").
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
const USER = 'redteam-endactor'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU = { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args)
  return { data: data as unknown, err: error ? error.message : null }
}

async function sessionRow(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('ended_at, voided_at, end_reason, end_reason_text, end_actor, deleted_at')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data
}

test.describe('Red Team: end_actor forgery (PV)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let orgId: string
  let ins: SupabaseClient
  let insId: string
  let stuId: string
  let stu: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  /** Open sitting invigilated by INS holding STU's attempt; finished when `finished`. */
  async function attempt(finished: boolean) {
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
        ...(finished
          ? {
              ended_at: new Date(Date.now() - 60_000).toISOString(),
              score_percentage: 80,
              passed: true,
            }
          : {}),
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

  async function denyPatch(sessionId: string, value: string) {
    for (const client of [ins, stu, egmontAdmin]) {
      const r = await client
        .from('quiz_sessions')
        .update({ end_actor: value })
        .eq('id', sessionId)
        .select('id')
      expect(r.error?.code).toBe('42501')
      expect(r.data).toBeNull()
    }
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

  test('PV: invigilator-ended attempt cannot be relabelled admin', async () => {
    const sessionId = await attempt(false)
    // CONTROL: the invigilator's end records end_actor invigilator.
    expect(
      (
        await call(ins, 'end_internal_attempt', {
          p_session_id: sessionId,
          p_reason: 'misconduct',
          p_text: `${MARKER} phone`,
        })
      ).err,
    ).toBeNull()
    const ended = await sessionRow(admin, sessionId)
    expect(ended).toMatchObject({ end_reason: 'misconduct', end_actor: 'invigilator' })

    await denyPatch(sessionId, 'admin')
    const replay = await call(egmontAdmin, 'end_finished_attempt_misconduct', {
      p_session_id: sessionId,
      p_text: `${MARKER} replay`,
    })
    expect(replay.err).toBe('attempt_voided')
    const relive = await call(egmontAdmin, 'end_internal_attempt', {
      p_session_id: sessionId,
      p_reason: 'misconduct',
      p_text: `${MARKER} replay`,
    })
    expect(relive.err).toBe('attempt_not_running')
    expect(await sessionRow(admin, sessionId)).toEqual(ended)

    // CONTROL: absent the grant guard (service role) the column is rewritable.
    const sr = await admin
      .from('quiz_sessions')
      .update({ end_actor: 'admin' })
      .eq('id', sessionId)
      .select('end_actor')
    expect(sr.error).toBeNull()
    expect(sr.data).toEqual([{ end_actor: 'admin' }])
  })

  test('PV: admin-ended finished attempt cannot be relabelled invigilator', async () => {
    const sessionId = await attempt(true)
    // CONTROL: the admin's finished-attempt void records end_actor admin.
    expect(
      (
        await call(egmontAdmin, 'end_finished_attempt_misconduct', {
          p_session_id: sessionId,
          p_text: `${MARKER} notes`,
        })
      ).err,
    ).toBeNull()
    const ended = await sessionRow(admin, sessionId)
    expect(ended).toMatchObject({ end_reason: 'misconduct', end_actor: 'admin' })

    await denyPatch(sessionId, 'invigilator')
    const replay = await call(ins, 'end_internal_attempt', {
      p_session_id: sessionId,
      p_reason: 'misconduct',
      p_text: `${MARKER} replay`,
    })
    expect(replay.err).toBe('attempt_not_running')
    expect(await sessionRow(admin, sessionId)).toEqual(ended)
  })
})
