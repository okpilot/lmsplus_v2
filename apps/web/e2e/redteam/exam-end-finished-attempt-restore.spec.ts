/**
 * Red Team Spec: pruned-entry restore on a misconduct void of a passed attempt (Vector PT, #1778)
 *
 * PT: a student whose pass pruned their entry in sitting B tries to get it back without an admin void:
 * `restore_pruned_entries` via PostgREST (public and private profile), un-deleting the pruned entry,
 * and `end_finished_attempt_misconduct` as owner, invigilator and cross-org admin. After every
 * refusal sitting B holds no live entry for the student and no `entry_auto_restored` audit row.
 * CONTROL: the same-org admin void restores one fresh entry in B with its audit row and
 * `entries_restored: 1` on the attempt_ended audit.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; subject E2E_REDTEAM_SIT_SUBJECT_PREFIX; end text
 * MARKER. afterEach soft-deletes sessions, then cleanupSittingFixtures (per-step accumulator).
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
  insertSittingRow,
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
const USER = 'redteam-endrestore'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const STU = { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` }
const DAY = 86_400_000

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args)
  return { data: data as unknown, err: error ? error.message : null }
}

async function must<T>(
  p: PromiseLike<{ data: T | null; error: { message: string } | null }>,
  label: string,
): Promise<T> {
  const { data, error } = await p
  if (error || data === null) throw new Error(`${label}: ${error?.message ?? 'no data'}`)
  return data
}

test.describe('Red Team: pruned-entry restore (PT)', () => {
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
  let courseId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function code(entryId: string, subjectId: string, consumedBy?: string) {
    const row: Record<string, unknown> = {
      code: randomCode(),
      organization_id: orgId,
      issued_by: egmontAdminId,
      sitting_entry_id: entryId,
      student_id: stuId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    }
    if (consumedBy) {
      row.consumed_at = new Date().toISOString()
      row.consumed_session_id = consumedBy
    }
    await must(admin.from('internal_exam_codes').insert(row).select('id').single(), 'code')
  }

  /** Passed attempt in open sitting A; entry in scheduled sitting B pruned by that pass. */
  async function prunedByPass() {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    await must(
      admin.from('easa_subjects').update({ course_id: courseId }).eq('id', subjectId).select('id'),
      'subject course',
    )
    await must(
      admin
        .from('exam_configs')
        .insert({
          organization_id: orgId,
          subject_id: subjectId,
          enabled: true,
          total_questions: 10,
          time_limit_seconds: 1800,
          pass_mark: 75,
        })
        .select('id'),
      'exam config',
    )

    const sitA = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sitA)
    expect((await call(egmontAdmin, 'start_exam_sitting', { p_sitting_id: sitA })).err).toBeNull()
    const tomorrow = new Date(Date.now() + DAY)
    tomorrow.setUTCHours(9, 0, 0, 0)
    const sitB = await insertSittingRow(admin, {
      orgId,
      adminId: egmontAdminId,
      scheduledAt: tomorrow,
    })
    track.sittingIds.push(sitB)
    for (const sid of [sitA, sitB]) {
      await must(
        admin
          .from('exam_sitting_candidates')
          .insert({ organization_id: orgId, sitting_id: sid, user_id: stuId })
          .select('id'),
        'candidate',
      )
    }

    const entryA = await insertEntry(admin, { orgId, sittingId: sitA, userId: stuId, subjectId })
    const s = await must(
      admin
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
        .single(),
      'session',
    )
    const sessionId = s.id as string
    sessionIds.push(sessionId)
    await code(entryA, subjectId, sessionId)

    const entryB = await insertEntry(admin, { orgId, sittingId: sitB, userId: stuId, subjectId })
    await code(entryB, subjectId)
    expect(
      (await call(egmontAdmin, 'get_exam_sitting_summary', { p_sitting_id: sitB })).err,
    ).toBeNull()
    const gone = await must(
      admin.from('exam_sitting_entries').select('deleted_at').eq('id', entryB).single(),
      'pruned entry',
    )
    expect(gone.deleted_at, 'precondition: the pass pruned the B entry').not.toBeNull()
    return { sessionId, subjectId, sitA, sitB, entryB }
  }

  async function liveEntries(sitB: string) {
    return must(
      admin
        .from('exam_sitting_entries')
        .select('id')
        .eq('sitting_id', sitB)
        .eq('user_id', stuId)
        .is('deleted_at', null),
      'live entries',
    )
  }

  async function restoredAudits(sitB: string) {
    return must(
      admin
        .from('audit_events')
        .select('actor_id, metadata')
        .eq('event_type', 'exam_sitting.entry_auto_restored')
        .eq('resource_id', sitB),
      'restored audits',
    )
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    const x = await seedCrossOrgAdmin()
    const c = await must(
      admin.from('courses').select('id').eq('code', 'PPL_A').single(),
      'course PPL_A',
    )
    courseId = c.id as string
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
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', sess)
        .is('deleted_at', null)
        .select('id')
      if (error) errors.push(`sessions: ${error.message}`)
      else if (data && data.length > 0) console.log(`cleanup quiz_sessions: ${data.length} row(s)`)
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

  test('PT: no caller but the same-org admin void restores a pruned entry', async () => {
    const { sessionId, subjectId, sitA, sitB, entryB } = await prunedByPass()
    const restoreArgs = {
      p_org: orgId,
      p_passing_session_id: sessionId,
      p_student: stuId,
      p_subject: subjectId,
      p_sitting_a: sitA,
      p_actor: stuId,
      p_role: 'admin',
    }

    for (const client of [stu, ins, egmontAdmin]) {
      const pub = await call(client, 'restore_pruned_entries', restoreArgs)
      expect(pub.err).not.toBeNull()
      expect(pub.data).toBeNull()
      const priv = await client.schema('private').rpc('restore_pruned_entries', restoreArgs)
      expect(priv.error).not.toBeNull()
      expect(priv.data).toBeNull()
    }

    const undelete = await stu
      .from('exam_sitting_entries')
      .update({ deleted_at: null })
      .eq('id', entryB)
      .select('id')
    expect(undelete.data ?? []).toEqual([])

    const args = { p_session_id: sessionId, p_text: `${MARKER} restore` }
    for (const client of [stu, ins]) {
      const r = await call(client, FN, args)
      expect(r.err).toBe('not_admin')
    }
    expect((await call(crossAdmin, FN, args)).err).toBe('sitting_not_found')

    expect(await liveEntries(sitB)).toEqual([])
    expect(await restoredAudits(sitB)).toEqual([])
    const still = await must(
      admin.from('exam_sitting_entries').select('deleted_at').eq('id', entryB).single(),
      'pruned entry after attacks',
    )
    expect(still.deleted_at).not.toBeNull()

    // CONTROL: the same-org admin void restores one fresh entry in B.
    expect((await call(egmontAdmin, FN, args)).err).toBeNull()
    const live = await liveEntries(sitB)
    expect(live).toHaveLength(1)
    expect(live[0]?.id).not.toBe(entryB)
    const restored = await restoredAudits(sitB)
    expect(restored).toHaveLength(1)
    expect(restored[0]).toMatchObject({
      actor_id: egmontAdminId,
      metadata: {
        old_entry_id: entryB,
        entry_id: live[0]?.id,
        student_id: stuId,
        restored_from_session_id: sessionId,
      },
    })
    const ended = await must(
      admin
        .from('audit_events')
        .select('metadata')
        .eq('event_type', 'internal_exam.attempt_ended')
        .eq('resource_id', sessionId),
      'ended audit',
    )
    expect(ended).toHaveLength(1)
    expect(ended[0]?.metadata).toMatchObject({ was_finished: true, entries_restored: 1 })
  })
})
