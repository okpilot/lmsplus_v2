// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: end_internal_attempt caller scope + concurrent end (Vectors PD, PE, #1778)
 *
 * PD: a running internal-exam attempt in a sitting invigilated by C. Callers: anon, the attempt's
 * own student, same-org non-invigilator instructor B, a cross-org admin, C after the admin
 * reassigns the sitting to D, and D deactivated (users.deleted_at) then demoted to student. Expected: anon 42501; student/demoted D `not_staff`; deactivated D
 * `not_authenticated`; B, cross-org
 * admin, reassigned-away C `sitting_not_found`; session, code and audit unchanged.
 * CONTROL: restored D ends the attempt as technical; session voided with reason, code voided
 * `attempt_ended_technical`, one attempt_ended audit row.
 *
 * PE: four parallel ends of one running attempt (admin technical x2, invigilator D misconduct x2).
 * Expected: exactly one success; losers `attempt_not_running`; stored reason = winner's; one
 * attempt_ended audit row; the code is voided iff the winner chose technical.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; end text carries MARKER. afterEach restores D
 * (deleted_at null, role instructor), soft-deletes sessions, then cleanupSittingFixtures.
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
const USER = 'redteam-endatt'
const INS_B = { email: `${USER}-b@lmsplus.local`, password: `${USER}-b-2026!` }
const INS_C = { email: `${USER}-c@lmsplus.local`, password: `${USER}-c-2026!` }
const INS_D = { email: `${USER}-d@lmsplus.local`, password: `${USER}-d-2026!` }
const STU_1 = { email: `${USER}-s1@lmsplus.local`, password: `${USER}-s1-2026!` }
const STU_2 = { email: `${USER}-s2@lmsplus.local`, password: `${USER}-s2-2026!` }

type Attempt = { sid: string; sessionId: string; codeId: string }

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
    .select('ended_at, voided_at, end_reason, end_reason_text, correct_count')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data
}

async function codeOf(admin: Admin, id: string) {
  const { data, error } = await admin
    .from('internal_exam_codes')
    .select('voided_at, voided_by, void_reason')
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

async function setUser(admin: Admin, id: string, patch: Record<string, unknown>) {
  const { error } = await admin.from('users').update(patch).eq('id', id)
  if (error) throw new Error(`users ${id}: ${error.message}`)
}

test.describe('Red Team: end_internal_attempt scope and concurrent end (PD, PE)', () => {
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
  let stu1Id: string
  let stu2Id: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function runningAttempt(invigilatorId: string, studentId: string): Promise<Attempt> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmontAdmin, invigilatorId)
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
        student_id: studentId,
        subject_id: subjectId,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        consumed_at: new Date().toISOString(),
        consumed_session_id: sessionId,
      })
      .select('id')
      .single()
    if (c.error || !c.data) throw new Error(`code: ${c.error?.message}`)
    return { sid, sessionId, codeId: c.data.id as string }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const x = await seedCrossOrgAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    stu1Id = await upsertUser(admin, STU_1.email, STU_1.password, orgId)
    stu2Id = await upsertUser(admin, STU_2.email, STU_2.password, orgId)
    await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
    insCId = await upsertUser(admin, INS_C.email, INS_C.password, orgId, 'instructor')
    insDId = await upsertUser(admin, INS_D.email, INS_D.password, orgId, 'instructor')
    await setUser(admin, insDId, { deleted_at: null, role: 'instructor' })
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    cross = await createAuthenticatedClient(x.email, x.password)
    insB = await createAuthenticatedClient(INS_B.email, INS_B.password)
    insC = await createAuthenticatedClient(INS_C.email, INS_C.password)
    insD = await createAuthenticatedClient(INS_D.email, INS_D.password)
    stu1 = await createAuthenticatedClient(STU_1.email, STU_1.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const now = new Date().toISOString()
    const sess = sessionIds.splice(0)
    const steps: [
      string,
      () => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
    ][] = [
      [
        'restore D',
        () =>
          admin
            .from('users')
            .update({ deleted_at: null, role: 'instructor' })
            .eq('id', insDId)
            .select('id'),
      ],
      [
        'sessions',
        () =>
          admin
            .from('quiz_sessions')
            .update({ deleted_at: now })
            .in('id', sess)
            .is('deleted_at', null)
            .select('id'),
      ],
    ]
    for (const [label, run] of steps) {
      try {
        const { data, error } = await run()
        if (error) errors.push(`${label}: ${error.message}`)
        else if (data && data.length > 0) console.log(`cleanup ${label}: ${data.length} row(s)`)
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('PD: only the current invigilator or an org admin, active, can end the attempt', async () => {
    const { sid, sessionId, codeId } = await runningAttempt(insCId, stu1Id)
    expect(
      await call(egmontAdmin, 'update_exam_sitting', {
        p_sitting_id: sid,
        p_invigilator_id: insDId,
      }),
      'reassign',
    ).toBeNull()
    const sessionBefore = await sessionOf(admin, sessionId)
    const codeBefore = await codeOf(admin, codeId)
    expect(sessionBefore).toMatchObject({ ended_at: null, voided_at: null, end_reason: null })
    expect(codeBefore.voided_at).toBeNull()

    const anonErr = await call(
      createClient(SUPABASE_URL, ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      }),
      'end_internal_attempt',
      endArgs(sessionId, 'misconduct', 'anon'),
    )
    expect(anonErr?.code, 'anon').toBe('42501')

    const probes: [string, SupabaseClient, RegExp][] = [
      ['student', stu1, /not_staff/],
      ['non-invigilator B', insB, /sitting_not_found/],
      ['cross-org admin', cross, /sitting_not_found/],
      ['reassigned-away C', insC, /sitting_not_found/],
    ]
    for (const [label, client, token] of probes) {
      for (const reason of ['misconduct', 'technical']) {
        const err = await call(client, 'end_internal_attempt', endArgs(sessionId, reason, label))
        expect(err?.message, `${label} ${reason}`).toMatch(token)
      }
    }
    for (const [label, patch, token] of [
      ['deactivated D', { deleted_at: new Date().toISOString() }, /^not_authenticated$/],
      ['demoted D', { deleted_at: null, role: 'student' }, /not_staff/],
    ] as const) {
      await setUser(admin, insDId, patch)
      // The restore ended the sign-in too, so D signs in again.
      if (patch.deleted_at === null)
        insD = await createAuthenticatedClient(INS_D.email, INS_D.password)
      const err = await call(insD, 'end_internal_attempt', endArgs(sessionId, 'technical', label))
      expect(err?.message, label).toMatch(token)
    }

    expect(await sessionOf(admin, sessionId)).toEqual(sessionBefore)
    expect(await codeOf(admin, codeId)).toEqual(codeBefore)
    expect(await endedAudits(admin, sessionId)).toEqual([])

    // CONTROL: restored D ends the attempt as technical.
    await setUser(admin, insDId, { deleted_at: null, role: 'instructor' })
    expect(
      await call(insD, 'end_internal_attempt', endArgs(sessionId, 'technical', 'D')),
    ).toBeNull()
    const after = await sessionOf(admin, sessionId)
    expect(after.ended_at).not.toBeNull()
    expect(after.voided_at).not.toBeNull()
    expect(after).toMatchObject({ end_reason: 'technical', end_reason_text: `${MARKER} D` })
    expect(await codeOf(admin, codeId)).toMatchObject({
      voided_by: insDId,
      void_reason: 'attempt_ended_technical',
    })
    const audits = await endedAudits(admin, sessionId)
    expect(audits.map((r) => r.actor_id)).toEqual([insDId])
  })

  test('PE: concurrent ends have exactly one winner and one audit row', async () => {
    const { sessionId, codeId } = await runningAttempt(insDId, stu2Id)
    const callers: [SupabaseClient, string, string][] = [
      [egmontAdmin, 'technical', egmontAdminId],
      [insD, 'misconduct', insDId],
      [egmontAdmin, 'technical', egmontAdminId],
      [insD, 'misconduct', insDId],
    ]
    const results = await Promise.all(
      callers.map(([client, reason], i) =>
        call(client, 'end_internal_attempt', endArgs(sessionId, reason, `race ${i}`)),
      ),
    )
    const winners = results.flatMap((r, i) => (r === null ? [i] : []))
    expect(winners, JSON.stringify(results)).toHaveLength(1)
    for (const r of results) if (r !== null) expect(r.message).toBe('attempt_not_running')
    const w = winners[0] as number
    const [, winReason, winActor] = callers[w] as [SupabaseClient, string, string]

    const s = await sessionOf(admin, sessionId)
    expect(s.voided_at).not.toBeNull()
    expect(s).toMatchObject({ end_reason: winReason, end_reason_text: `${MARKER} race ${w}` })
    const audits = await endedAudits(admin, sessionId)
    expect(audits.map((r) => r.actor_id)).toEqual([winActor])
    const code = await codeOf(admin, codeId)
    if (winReason === 'technical') {
      expect(code).toMatchObject({ voided_by: winActor, void_reason: 'attempt_ended_technical' })
    } else {
      expect(code.voided_at).toBeNull()
    }
  })
})
