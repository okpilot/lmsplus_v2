/**
 * Red Team Spec: end_finished_attempt_misconduct double-void race and soft-delete gates (Vectors PX, PY, #1778)
 *
 * PX: two concurrent same-org admin calls on one finished attempt → exactly one succeeds, the other
 * raises `attempt_voided`; exactly one `internal_exam.attempt_ended` audit row. The succeeding call is
 * the control arm (the void does land).
 *
 * PY: a soft-deleted admin with a live JWT → `not_admin`; a soft-deleted sitting entry or a soft-deleted
 * session → `sitting_not_found`; every refused row stays unvoided with no audit row. CONTROL: the same
 * throwaway admin token voids a finished attempt before its soft-delete.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; end text carries MARKER. afterEach soft-deletes
 * sessions, then cleanupSittingFixtures (per-step accumulator). The throwaway admin is revived in
 * beforeAll and left soft-deleted by afterAll.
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
const FN = 'end_finished_attempt_misconduct'
const USER = 'redteam-endfin-px'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU = { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` }
const SDA = { email: `${USER}-sda@lmsplus.local`, password: `${USER}-sda-2026!` }

async function call(client: SupabaseClient, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(FN, args)
  return { data: data as unknown, err: error ? error.message : null }
}

async function sessionRow(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('voided_at, score_percentage, passed, end_reason, end_reason_text, end_actor')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data
}

async function endedAudits(admin: Admin, sessionId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id')
    .eq('event_type', 'internal_exam.attempt_ended')
    .eq('resource_id', sessionId)
  if (error) throw new Error(`audit ${sessionId}: ${error.message}`)
  return data ?? []
}

async function setUserDeleted(admin: Admin, id: string, deleted: boolean) {
  const { data, error } = await admin
    .from('users')
    .update({ deleted_at: deleted ? new Date().toISOString() : null })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(`users ${id}: ${error.message}`)
  if (!data?.length) throw new Error(`users ${id}: no row updated`)
}

test.describe('Red Team: end_finished_attempt_misconduct race + soft-delete (PX, PY)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let orgId: string
  let insId: string
  let stuId: string
  let sdaId: string
  let sda: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  /** Open sitting invigilated by INS holding STU's finished, passed attempt. */
  async function finishedAttempt() {
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    const st = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(st.error).toBeNull()
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const cand = await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgId, sitting_id: sid, user_id: stuId })
    if (cand.error && cand.error.code !== '23505')
      throw new Error(`candidate: ${cand.error.message}`)
    const entryId = await insertEntry(admin, { orgId, sittingId: sid, userId: stuId, subjectId })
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
      sitting_entry_id: entryId,
      student_id: stuId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    return { sessionId, entryId }
  }

  async function expectUntouched(sessionId: string) {
    expect(await sessionRow(admin, sessionId)).toMatchObject({
      voided_at: null,
      score_percentage: 80,
      passed: true,
      end_reason: null,
      end_actor: null,
    })
    expect(await endedAudits(admin, sessionId)).toHaveLength(0)
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    stuId = await upsertUser(admin, STU.email, STU.password, orgId)
    sdaId = await upsertUser(admin, SDA.email, SDA.password, orgId, 'admin')
    await setUserDeleted(admin, sdaId, false)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    sda = await createAuthenticatedClient(SDA.email, SDA.password)
  })

  test.afterAll(async () => {
    if (sdaId) await setUserDeleted(admin, sdaId, true)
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

  test('PX: concurrent double void lands once with one audit row', async () => {
    for (let i = 0; i < 3; i++) {
      const { sessionId } = await finishedAttempt()
      const args = { p_session_id: sessionId, p_text: `${MARKER} race ${i}` }
      const results = await Promise.all([call(egmontAdmin, args), call(egmontAdmin, args)])
      const errs = results.map((r) => r.err).sort()
      expect(errs).toEqual(['attempt_voided', null].sort())
      for (const r of results) expect(r.data).toBeNull()
      expect(await sessionRow(admin, sessionId)).toMatchObject({
        score_percentage: null,
        passed: null,
        end_reason: 'misconduct',
        end_reason_text: `${MARKER} race ${i}`,
        end_actor: 'admin',
      })
      expect(await endedAudits(admin, sessionId)).toEqual([{ actor_id: egmontAdminId }])
      // A sequential retry after the race is refused too.
      expect((await call(egmontAdmin, args)).err).toBe('attempt_voided')
      expect(await endedAudits(admin, sessionId)).toHaveLength(1)
    }
  })

  test('PY: soft-deleted admin, entry or session cannot be voided', async () => {
    const ctl = await finishedAttempt()
    const forAdmin = await finishedAttempt()
    const forEntry = await finishedAttempt()
    const forSession = await finishedAttempt()

    // CONTROL: the throwaway admin token voids while the admin is live.
    expect(
      (await call(sda, { p_session_id: ctl.sessionId, p_text: `${MARKER} ctl` })).err,
    ).toBeNull()
    expect((await sessionRow(admin, ctl.sessionId)).voided_at).not.toBeNull()

    await setUserDeleted(admin, sdaId, true)
    const softAdmin = await call(sda, { p_session_id: forAdmin.sessionId, p_text: `${MARKER} sd` })
    expect(softAdmin.err).toBe('not_admin')
    expect(softAdmin.data).toBeNull()
    await expectUntouched(forAdmin.sessionId)

    const ent = await admin
      .from('exam_sitting_entries')
      .update({ deleted_at: new Date().toISOString(), deleted_by: egmontAdminId })
      .eq('id', forEntry.entryId)
      .select('id')
    expect(ent.error).toBeNull()
    expect(ent.data).toHaveLength(1)
    const softEntry = await call(egmontAdmin, {
      p_session_id: forEntry.sessionId,
      p_text: `${MARKER} entry`,
    })
    expect(softEntry.err).toBe('sitting_not_found')
    await expectUntouched(forEntry.sessionId)

    const ses = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', forSession.sessionId)
      .select('id')
    expect(ses.error).toBeNull()
    expect(ses.data).toHaveLength(1)
    const softSession = await call(egmontAdmin, {
      p_session_id: forSession.sessionId,
      p_text: `${MARKER} session`,
    })
    expect(softSession.err).toBe('sitting_not_found')
    await expectUntouched(forSession.sessionId)
  })
})
