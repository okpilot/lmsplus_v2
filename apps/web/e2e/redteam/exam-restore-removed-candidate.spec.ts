/**
 * Red Team Spec: restore never re-enters a student the admin removed as a candidate (Vector PU, #1778)
 *
 * PU: the student's pass in sitting A pruned their entry in sitting B; the admin then removes the
 * student as a candidate of B. The admin's misconduct void of the passed attempt must not restore
 * the B entry. Expected: the void commits, B holds no live entry for the student, no
 * entry_auto_restored audit, attempt_ended audit carries entries_restored 0.
 * CONTROL: the same fixture with the candidate kept restores one fresh entry (entries_restored 1).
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
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const FN = 'end_finished_attempt_misconduct'
const USER = 'redteam-restorecand'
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

test.describe('Red Team: restore skips a removed candidate (PU)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let orgId: string
  let insId: string
  let stuId: string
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
    const c = await must(
      admin.from('courses').select('id').eq('code', 'PPL_A').single(),
      'course PPL_A',
    )
    courseId = c.id as string
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    stuId = await upsertUser(admin, STU.email, STU.password, orgId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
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

  async function voidAndRead(sessionId: string, sitB: string) {
    const r = await call(egmontAdmin, FN, { p_session_id: sessionId, p_text: `${MARKER} cand` })
    expect(r.err).toBeNull()
    const ended = await must(
      admin
        .from('audit_events')
        .select('metadata')
        .eq('event_type', 'internal_exam.attempt_ended')
        .eq('resource_id', sessionId),
      'ended audit',
    )
    expect(ended).toHaveLength(1)
    return {
      live: await liveEntries(sitB),
      restored: await restoredAudits(sitB),
      meta: ended[0]?.metadata,
    }
  }

  test('PU control: a kept candidate gets the pruned entry restored', async () => {
    const { sessionId, sitB, entryB } = await prunedByPass()
    const out = await voidAndRead(sessionId, sitB)
    expect(out.live).toHaveLength(1)
    expect(out.live[0]?.id).not.toBe(entryB)
    expect(out.restored).toHaveLength(1)
    expect(out.meta).toMatchObject({ was_finished: true, entries_restored: 1 })
  })

  test('PU: a candidate removed from B is not re-entered by the void', async () => {
    const { sessionId, sitB } = await prunedByPass()
    const removed = await must(
      admin
        .from('exam_sitting_candidates')
        .update({ deleted_at: new Date().toISOString() })
        .eq('sitting_id', sitB)
        .eq('user_id', stuId)
        .is('deleted_at', null)
        .select('id'),
      'remove candidate',
    )
    expect(removed).toHaveLength(1)
    const out = await voidAndRead(sessionId, sitB)
    expect(out.live).toEqual([])
    expect(out.restored).toEqual([])
    expect(out.meta).toMatchObject({ was_finished: true, entries_restored: 0 })
    const voided = await must(
      admin.from('quiz_sessions').select('voided_at, end_reason').eq('id', sessionId).single(),
      'voided session',
    )
    expect(voided.voided_at).not.toBeNull()
    expect(voided.end_reason).toBe('misconduct')
  })
})
