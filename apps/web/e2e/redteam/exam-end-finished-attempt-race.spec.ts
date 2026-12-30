// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: end_finished_attempt_misconduct concurrency and soft-deleted admin (Vectors PQ, PR, #1778)
 *
 * PQ: four concurrent calls over two sessions of one same-org admin on one finished attempt → exactly one
 * succeeds, the rest raise `attempt_voided`; one audit row; the stored text is the winner's.
 * CONTROL: the winning call is the guarded effect (void + audit) occurring once.
 *
 * PR: a soft-deleted admin holding a still-valid JWT → `not_authenticated`, row and audit untouched.
 * CONTROL: a new sign-in, after the admin row is revived, voids the same attempt.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; end text carries MARKER. afterEach soft-deletes
 * sessions, then cleanupSittingFixtures; the PR admin is left soft-deleted.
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
import {
  E2E_REDTEAM_NOTE_MARKER,
  E2E_REDTEAM_PR_SOFTDEL_ADMIN_EMAIL,
  E2E_REDTEAM_PR_SOFTDEL_ADMIN_PASSWORD,
} from './helpers/seed-markers'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const FN = 'end_finished_attempt_misconduct'
const USER = 'redteam-endfin-race'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU = { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` }

async function call(client: SupabaseClient, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(FN, args)
  return { data: data as unknown, err: error ? error.message : null }
}

async function sessionRow(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('ended_at, voided_at, score_percentage, passed, end_reason, end_reason_text')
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

async function setDeleted(admin: Admin, userId: string, deleted: boolean) {
  const { data, error } = await admin
    .from('users')
    .update({ deleted_at: deleted ? new Date().toISOString() : null })
    .eq('id', userId)
    .select('id')
  if (error) throw new Error(`users ${userId}: ${error.message}`)
  if (!data?.length) throw new Error(`users ${userId}: no row updated`)
}

test.describe('Red Team: end_finished_attempt_misconduct race and soft-deleted admin (PQ, PR)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdmin2: SupabaseClient
  let egmontAdminId: string
  let prAdmin: SupabaseClient
  let prAdminId: string
  let orgId: string
  let insId: string
  let stuId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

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
    prAdminId = await upsertUser(
      admin,
      E2E_REDTEAM_PR_SOFTDEL_ADMIN_EMAIL,
      E2E_REDTEAM_PR_SOFTDEL_ADMIN_PASSWORD,
      orgId,
      'admin',
    )
    await setDeleted(admin, prAdminId, false)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    egmontAdmin2 = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    prAdmin = await createAuthenticatedClient(
      E2E_REDTEAM_PR_SOFTDEL_ADMIN_EMAIL,
      E2E_REDTEAM_PR_SOFTDEL_ADMIN_PASSWORD,
    )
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
      else if ((data?.length ?? 0) !== sess.length)
        errors.push(`sessions soft-deleted ${data?.length ?? 0} of ${sess.length}`)
    } catch (e) {
      errors.push(`sessions: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await setDeleted(admin, prAdminId, true)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('PQ: concurrent misconduct ends void a finished attempt exactly once', async () => {
    const sessionId = await finishedAttempt()
    expect(await sessionRow(admin, sessionId)).toMatchObject({ voided_at: null, end_reason: null })

    const clients = [egmontAdmin, egmontAdmin2, egmontAdmin, egmontAdmin2]
    const results = await Promise.all(
      clients.map((c, i) => call(c, { p_session_id: sessionId, p_text: `${MARKER} race ${i}` })),
    )
    const winners = results.map((r, i) => ({ ...r, i })).filter((r) => r.err === null)
    expect(winners).toHaveLength(1)
    for (const r of results) if (r.err !== null) expect(r.err).toBe('attempt_voided')

    const after = await sessionRow(admin, sessionId)
    expect(after).toMatchObject({
      score_percentage: null,
      passed: null,
      end_reason: 'misconduct',
      end_reason_text: `${MARKER} race ${winners[0]?.i}`,
    })
    expect(after.voided_at).not.toBeNull()
    expect(await endedAudits(admin, sessionId)).toHaveLength(1)
  })

  test('PR: a soft-deleted admin with a still-valid JWT cannot void a finished attempt', async () => {
    const sessionId = await finishedAttempt()
    const before = await sessionRow(admin, sessionId)
    expect(before).toMatchObject({ voided_at: null, score_percentage: 80, passed: true })
    const args = { p_session_id: sessionId, p_text: `${MARKER} softdel` }

    await setDeleted(admin, prAdminId, true)
    const r = await call(prAdmin, args)
    expect(r.err).toBe('not_authenticated')
    expect(r.data).toBeNull()
    expect(await sessionRow(admin, sessionId)).toEqual(before)
    expect(await endedAudits(admin, sessionId)).toHaveLength(0)

    // CONTROL: the admin voids after the restore and a new sign-in.
    await setDeleted(admin, prAdminId, false)
    prAdmin = await createAuthenticatedClient(
      E2E_REDTEAM_PR_SOFTDEL_ADMIN_EMAIL,
      E2E_REDTEAM_PR_SOFTDEL_ADMIN_PASSWORD,
    )
    expect((await call(prAdmin, args)).err).toBeNull()
    const after = await sessionRow(admin, sessionId)
    expect(after.voided_at).not.toBeNull()
    expect(after.end_reason).toBe('misconduct')
    const audits = await endedAudits(admin, sessionId)
    expect(audits).toEqual([{ actor_id: prAdminId }])
  })
})
