/**
 * Red Team Spec: scope of the staff-read settle of overdue internal-exam attempts (Vectors QO, QP, #1939)
 *
 * Surface: get_exam_sitting_summary / get_invigilation_sitting → private.settle_overdue_internal_attempts
 * (mig 20261204000200).
 *
 * QO (cross-tenant): a foreign-org admin reads an Egmont sitting through both staff reads.
 *   Expected: `sitting_not_found`; the Egmont overdue attempt stays open, no audit row.
 *   CONTROL: the Egmont admin's get_exam_sitting_summary on the same sitting settles it.
 *
 * QP (idor): instructor I1 reads their own sitting S1 and the same-org sitting S2 invigilated by I2.
 *   Expected: S1 read succeeds, S2 read `sitting_not_found`; S2's overdue attempt stays open.
 *   CONTROL: I2's read of S2 settles it.
 *
 * Status: Expected to PASS.
 * Hermetic: sessions carry `config.e2e_marker` = E2E_REDTEAM_SETTLE_SCOPE_MARKER; afterEach
 * soft-deletes them, then cleanupSittingFixtures.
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
import { E2E_REDTEAM_SETTLE_SCOPE_MARKER } from './helpers/seed-markers'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_SETTLE_SCOPE_MARKER
const USER = 'redteam-settle-scope'
const LIMIT_S = 600
const OVERDUE_S = LIMIT_S + 30 + 300
const cred = (k: string) => ({
  email: `${USER}-${k}@lmsplus.local`,
  password: `${USER}-${k}-2026!`,
})
const I1 = cred('i1')
const I2 = cred('i2')
const STU = { a: cred('a'), b: cred('b') }

async function endedAt(admin: Admin, id: string): Promise<string | null> {
  const { data, error } = await admin.from('quiz_sessions').select('ended_at').eq('id', id).single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data.ended_at as string | null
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

test.describe('Red Team: settle scope of staff sitting reads (QO, QP)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let foreignAdmin: SupabaseClient
  let orgId: string
  let i1: SupabaseClient
  let i1Id: string
  let i2: SupabaseClient
  let i2Id: string
  const ids: Record<keyof typeof STU, string> = { a: '', b: '' }
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function sitting(invigilatorId: string): Promise<{ sid: string; subjectId: string }> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmontAdmin, invigilatorId)
    track.sittingIds.push(sid)
    const { error } = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(error).toBeNull()
    return { sid, subjectId }
  }

  async function overdueAttempt(
    sit: { sid: string; subjectId: string },
    studentId: string,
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
        started_at: new Date(Date.now() - OVERDUE_S * 1000).toISOString(),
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

  async function expectUnsettled(sessionId: string) {
    expect(await endedAt(admin, sessionId)).toBeNull()
    expect(await expiredAudits(admin, sessionId)).toEqual([])
  }

  async function expectSettled(sessionId: string, studentId: string) {
    expect(await endedAt(admin, sessionId)).not.toBeNull()
    const audits = await expiredAudits(admin, sessionId)
    expect(audits).toHaveLength(1)
    expect(audits[0]?.actor_id).toBe(studentId)
    expect(audits[0]?.metadata).toMatchObject({ automatic: true, reason: 'overdue_zero_answers' })
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    i1Id = await upsertUser(admin, I1.email, I1.password, orgId, 'instructor')
    i2Id = await upsertUser(admin, I2.email, I2.password, orgId, 'instructor')
    for (const k of Object.keys(STU) as (keyof typeof STU)[]) {
      ids[k] = await upsertUser(admin, STU[k].email, STU[k].password, orgId)
    }
    const f = await seedCrossOrgAdmin()
    expect(f.orgId).not.toBe(orgId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    foreignAdmin = await createAuthenticatedClient(f.email, f.password)
    i1 = await createAuthenticatedClient(I1.email, I1.password)
    i2 = await createAuthenticatedClient(I2.email, I2.password)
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

  test('QO: a foreign-org admin read does not settle an Egmont attempt', async () => {
    const sit = await sitting(i1Id)
    const victim = await overdueAttempt(sit, ids.a)
    await expectUnsettled(victim)

    const sum = await foreignAdmin.rpc('get_exam_sitting_summary', { p_sitting_id: sit.sid })
    expect(sum.data).toBeNull()
    expect(sum.error?.message).toMatch(/sitting_not_found/)
    const inv = await foreignAdmin.rpc('get_invigilation_sitting', { p_sitting_id: sit.sid })
    expect(inv.data).toBeNull()
    expect(inv.error?.message).toMatch(/sitting_not_found/)

    await expectUnsettled(victim)

    // CONTROL: the owning org's admin read settles the same attempt.
    const own = await egmontAdmin.rpc('get_exam_sitting_summary', { p_sitting_id: sit.sid })
    expect(own.error).toBeNull()
    expect(own.data).toHaveLength(1)
    await expectSettled(victim, ids.a)
  })

  test('QP: an instructor read settles only their own sitting', async () => {
    const s1 = await sitting(i1Id)
    const s2 = await sitting(i2Id)
    const victim = await overdueAttempt(s2, ids.b)
    await expectUnsettled(victim)

    const ownRead = await i1.rpc('get_invigilation_sitting', { p_sitting_id: s1.sid })
    expect(ownRead.error).toBeNull()
    expect(ownRead.data).toHaveLength(1)
    const foreignRead = await i1.rpc('get_invigilation_sitting', { p_sitting_id: s2.sid })
    expect(foreignRead.data).toBeNull()
    expect(foreignRead.error?.message).toMatch(/sitting_not_found/)

    await expectUnsettled(victim)

    // CONTROL: S2's own invigilator read settles the attempt.
    const ctl = await i2.rpc('get_invigilation_sitting', { p_sitting_id: s2.sid })
    expect(ctl.error).toBeNull()
    expect(ctl.data).toHaveLength(1)
    await expectSettled(victim, ids.b)
  })
})
