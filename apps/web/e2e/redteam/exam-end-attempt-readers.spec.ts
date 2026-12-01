/**
 * Red Team Spec: end-reason readers after end_internal_attempt (Vectors PJ, PK, #1778)
 *
 * PJ: list_my_internal_exam_history carries end_reason for the caller's own sessions only.
 * Expected: owner row = misconduct, voided, no score, no end_reason_text key; a peer student's
 * history holds none of the owner's session ids. CONTROL: the owner's finished unvoided session
 * in the same call returns end_reason null.
 *
 * PK: list_exam_sitting_roster (admin) carries end_reason without text; list_invigilation_roster
 * (staff) carries the text. Expected: invigilating instructor and owner student → `not_admin`;
 * cross-org admin → `sitting_not_found`; owner student on the invigilation roster → `not_staff`;
 * list_exam_sittings entries_finished excludes and entries_ended counts the voided attempt. CONTROL: same-org admin roster
 * shows voided_attempt + misconduct; invigilator roster shows the text; an unvoided finished entry
 * counts in entries_finished.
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
const USER = 'redteam-endread'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU_A = { email: `${USER}-a@lmsplus.local`, password: `${USER}-a-2026!` }
const STU_B = { email: `${USER}-b@lmsplus.local`, password: `${USER}-b-2026!` }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args)
  return { data: data as unknown, err: error ? error.message : null }
}

test.describe('Red Team: end-reason readers (PJ, PK)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let crossAdmin: SupabaseClient
  let orgId: string
  let ins: SupabaseClient
  let insId: string
  let stuA: string
  let stuB: string
  let stuAClient: SupabaseClient
  let stuBClient: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function sitting(): Promise<string> {
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    return sid
  }

  /** Candidate + entry + consumed code + running session for `studentId` in sitting `sid`. */
  async function attempt(
    sid: string,
    studentId: string,
    ended: boolean,
    o: { subjectId?: string; startedAgoMs?: number } = {},
  ) {
    const subjectId = o.subjectId ?? (await insertMarkedSubject(admin))
    if (!o.subjectId) track.subjectIds.push(subjectId)
    const cand = await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgId, sitting_id: sid, user_id: studentId })
    if (cand.error && cand.error.code !== '23505')
      throw new Error(`candidate: ${cand.error.message}`)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: studentId, subjectId })
    const startedAt = new Date(Date.now() - (o.startedAgoMs ?? 60_000)).toISOString()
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
        started_at: startedAt,
        ...(ended
          ? { ended_at: new Date().toISOString(), score_percentage: 80, passed: true }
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
      student_id: studentId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    return { sessionId, entryId: eid }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    const x = await seedCrossOrgAdmin()
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    stuA = await upsertUser(admin, STU_A.email, STU_A.password, orgId)
    stuB = await upsertUser(admin, STU_B.email, STU_B.password, orgId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    crossAdmin = await createAuthenticatedClient(x.email, x.password)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    stuAClient = await createAuthenticatedClient(STU_A.email, STU_A.password)
    stuBClient = await createAuthenticatedClient(STU_B.email, STU_B.password)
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
      else {
        if ((data?.length ?? 0) > 0)
          console.log(`[exam-end-attempt-readers] soft-deleted ${data?.length} sessions`)
        if ((data?.length ?? 0) < sess.length) {
          const done = new Set((data ?? []).map((r) => r.id as string))
          const rest = await admin
            .from('quiz_sessions')
            .select('id')
            .in(
              'id',
              sess.filter((id) => !done.has(id)),
            )
            .is('deleted_at', null)
          if (rest.error) errors.push(`sessions recheck: ${rest.error.message}`)
          else if ((rest.data?.length ?? 0) > 0)
            errors.push(`sessions not soft-deleted: ${rest.data?.map((r) => r.id).join(',')}`)
        }
      }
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

  test('PJ: exam history returns end_reason for own sessions only, no text, no score', async () => {
    const sid = await sitting()
    const sid2 = await sitting()
    expect((await call(egmontAdmin, 'start_exam_sitting', { p_sitting_id: sid })).err).toBeNull()
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const ended = await attempt(sid, stuA, false, { subjectId, startedAgoMs: 120_000 })
    const live = await attempt(sid2, stuA, true, { subjectId, startedAgoMs: 60_000 })
    const peer = await attempt(sid, stuB, false, { subjectId, startedAgoMs: 30_000 })
    expect(
      (
        await call(ins, 'end_internal_attempt', {
          p_session_id: ended.sessionId,
          p_reason: 'misconduct',
          p_text: `${MARKER} phone`,
        })
      ).err,
    ).toBeNull()
    // A peer's ended session never shifts the owner's numbering (misconduct stays counted: #1).
    expect(
      (
        await call(ins, 'end_internal_attempt', {
          p_session_id: peer.sessionId,
          p_reason: 'misconduct',
          p_text: `${MARKER} peer`,
        })
      ).err,
    ).toBeNull()

    const own = await call(stuAClient, 'list_my_internal_exam_history', {})
    expect(own.err).toBeNull()
    const rows = own.data as Record<string, unknown>[]
    const endedRow = rows.find((r) => r.id === ended.sessionId)
    const liveRow = rows.find((r) => r.id === live.sessionId)
    expect(endedRow).toMatchObject({
      end_reason: 'misconduct',
      score_percentage: null,
      passed: null,
      total_questions: 0,
      answered_count: 0,
      attempt_number: 1,
    })
    expect(endedRow?.voided_at).not.toBeNull()
    expect(endedRow?.attempt_number).toBe(1) // misconduct stays counted
    expect(liveRow?.attempt_number).toBe(2)
    expect(endedRow).not.toHaveProperty('end_reason_text')
    expect(JSON.stringify(rows)).not.toContain(MARKER)
    // CONTROL: the column varies per row — the owner's finished, unvoided session carries null.
    expect(liveRow).toMatchObject({ end_reason: null, voided_at: null, passed: true })

    const other = await call(stuBClient, 'list_my_internal_exam_history', {})
    expect(other.err).toBeNull()
    const otherIds = (other.data as { id: string }[]).map((r) => r.id)
    expect(otherIds).toContain(peer.sessionId)
    expect(otherIds).not.toContain(ended.sessionId)
    expect(otherIds).not.toContain(live.sessionId)
    expect(
      (other.data as { id: string; attempt_number: number | null }[]).find(
        (r) => r.id === peer.sessionId,
      )?.attempt_number,
    ).toBe(1)

    // Cross-org admin sees no sitting row; same-org admin counts both ended attempts.
    const listArgs = { p_scope: 'open', p_limit: 200, p_offset: 0 }
    const crossList = await call(crossAdmin, 'list_exam_sittings', listArgs)
    expect(crossList.err).toBeNull()
    expect((crossList.data as { id: string }[]).some((r) => r.id === sid)).toBe(false)
    const ownList = await call(egmontAdmin, 'list_exam_sittings', listArgs)
    expect(ownList.err).toBeNull()
    expect((ownList.data as Record<string, unknown>[]).find((r) => r.id === sid)).toMatchObject({
      entries_ended: 2,
    })
  })

  test('PK: admin roster end_reason without text; staff-only text; finished count excludes void', async () => {
    const sid = await sitting()
    expect((await call(egmontAdmin, 'start_exam_sitting', { p_sitting_id: sid })).err).toBeNull()
    const ended = await attempt(sid, stuA, false)
    const done = await attempt(sid, stuB, true)
    expect(
      (
        await call(ins, 'end_internal_attempt', {
          p_session_id: ended.sessionId,
          p_reason: 'misconduct',
          p_text: `${MARKER} notes`,
        })
      ).err,
    ).toBeNull()

    const rosterArgs = { p_sitting_id: sid, p_q: null, p_limit: 50, p_offset: 0, p_show: 'all' }
    for (const client of [ins, stuAClient]) {
      const r = await call(client, 'list_exam_sitting_roster', rosterArgs)
      expect(r.err).toBe('not_admin')
      expect(r.data).toBeNull()
    }
    const cross = await call(crossAdmin, 'list_exam_sitting_roster', rosterArgs)
    expect(cross.err).toBe('sitting_not_found')
    expect(cross.data).toBeNull()

    // CONTROL: same-org admin reads the end reason, never the text.
    const own = await call(egmontAdmin, 'list_exam_sitting_roster', rosterArgs)
    expect(own.err).toBeNull()
    const entries = (own.data as { entries: Record<string, unknown>[] }[]).flatMap((r) => r.entries)
    const endedEntry = entries.find((e) => e.entry_id === ended.entryId)
    expect(endedEntry).toMatchObject({
      status: 'voided_attempt',
      end_reason: 'misconduct',
      attempt_number: 1,
    })
    expect(endedEntry).not.toHaveProperty('end_reason_text')
    expect(entries.find((e) => e.entry_id === done.entryId)).toMatchObject({
      status: 'finished',
      end_reason: null,
    })
    expect(JSON.stringify(own.data)).not.toContain(MARKER)

    const invArgs = { p_sitting_id: sid, p_limit: 50, p_offset: 0 }
    const stuInv = await call(stuAClient, 'list_invigilation_roster', invArgs)
    expect(stuInv.err).toBe('not_staff')
    expect(stuInv.data).toBeNull()
    // CONTROL: the sitting's invigilator reads the text.
    const inv = await call(ins, 'list_invigilation_roster', invArgs)
    expect(inv.err).toBeNull()
    expect(
      (inv.data as Record<string, unknown>[]).find((r) => r.entry_id === ended.entryId),
    ).toMatchObject({
      status: 'voided_attempt',
      end_reason: 'misconduct',
      total_questions: 0,
      answered_count: 0,
      end_reason_text: `${MARKER} notes`,
    })

    const list = await call(egmontAdmin, 'list_exam_sittings', {
      p_scope: 'open',
      p_limit: 200,
      p_offset: 0,
    })
    expect(list.err).toBeNull()
    const row = (list.data as Record<string, unknown>[]).find((r) => r.id === sid)
    // The voided attempt is excluded; the unvoided finished one (control) counts.
    expect(row).toMatchObject({ entries: 2, entries_finished: 1, entries_ended: 1 })
  })
})
