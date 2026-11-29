/**
 * Red Team Spec: sitting-code start without a declaration version (Vector OQ, #1778)
 *
 * Attack: an admitted student of a REMOTE sitting calls start_internal_exam_session directly with
 * p_declaration_version omitted, and again with an explicit null.
 * Expected: both raise `declaration_required`; the code stays unconsumed; no internal_exam
 * session exists.
 * CONTROL: `remote-v1` then starts a session that stores the version.
 *
 * Hermetic: throwaway student; sitting carries EXAM_SITTING_E2E_PREFIX; afterEach soft-deletes the
 * student's internal_exam sessions, then cleanupSittingFixtures (per-step accumulator).
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { ensureExamConfig, pickSubjectWithQuestions } from './helpers/seed-quiz'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'
import { expectStartPayload, type StartedRow } from './helpers/start-payload'

type Admin = ReturnType<typeof getAdminClient>

const OQ_EMAIL = 'redteam-oq-student@lmsplus.local'
const OQ_PASSWORD = 'redteam-oq-student-2026!'

async function liveSessionCount(admin: Admin, userId: string): Promise<number> {
  const { count, error } = await admin
    .from('quiz_sessions')
    .select('id', { count: 'exact', head: true })
    .eq('student_id', userId)
    .eq('mode', 'internal_exam')
    .is('deleted_at', null)
  if (error) throw new Error(`sessions: ${error.message}`)
  return count ?? 0
}

async function consumedAt(admin: Admin, codeId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('internal_exam_codes')
    .select('consumed_at')
    .eq('id', codeId)
    .single()
  if (error || !data) throw new Error(`code read: ${error?.message}`)
  return data.consumed_at as string | null
}

test.describe('Red Team: omitted declaration version (OQ)', () => {
  let admin: Admin
  let adminClient: SupabaseClient
  let student: SupabaseClient
  let studentId: string
  let subjectId: string
  let orgId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    track.adminId = a.adminUserId
    orgId = a.orgId
    studentId = await upsertUser(admin, OQ_EMAIL, OQ_PASSWORD, a.orgId)
    const picked = await pickSubjectWithQuestions(admin, { orgId: a.orgId })
    subjectId = picked.subjectId
    await ensureExamConfig(a.orgId, subjectId, picked.topicId)
    adminClient = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    student = await createAuthenticatedClient(OQ_EMAIL, OQ_PASSWORD)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      const { error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('student_id', studentId)
        .eq('mode', 'internal_exam')
        .is('deleted_at', null)
      if (error) throw new Error(`sessions: ${error.message}`)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`OQ afterEach: ${errors.join('; ')}`)
  })

  test('OQ: a sitting code without a declaration version is refused and stays redeemable', async () => {
    const sittingId = await createSittingRpc(adminClient, track.adminId)
    track.sittingIds.push(sittingId)
    const { data: sit } = await admin
      .from('exam_sittings')
      .select('mode')
      .eq('id', sittingId)
      .single()
    expect(sit?.mode).toBe('remote')
    expect(
      (
        await adminClient.rpc('add_exam_sitting_candidates', {
          p_sitting_id: sittingId,
          p_user_ids: [studentId],
        })
      ).error,
    ).toBeNull()
    const ent = await adminClient.rpc('add_exam_sitting_entries', {
      p_sitting_id: sittingId,
      p_user_ids: [studentId],
      p_subject_ids: [subjectId],
    })
    expect(ent.error).toBeNull()
    expect(ent.data?.[0]?.added, JSON.stringify(ent.data)).toBe(1)
    expect(
      (await adminClient.rpc('start_exam_sitting', { p_sitting_id: sittingId })).error,
    ).toBeNull()
    expect(
      (await adminClient.rpc('issue_sitting_exam_codes', { p_sitting_id: sittingId })).error,
    ).toBeNull()

    const { data: entry, error: entryErr } = await admin
      .from('exam_sitting_entries')
      .select('id')
      .eq('sitting_id', sittingId)
      .eq('user_id', studentId)
      .is('deleted_at', null)
      .single()
    if (entryErr || !entry) throw new Error(`entry: ${entryErr?.message}`)
    const { data: code, error: codeErr } = await admin
      .from('internal_exam_codes')
      .select('id, code')
      .eq('sitting_entry_id', entry.id)
      .is('voided_at', null)
      .is('deleted_at', null)
      .single()
    if (codeErr || !code) throw new Error(`code: ${codeErr?.message}`)
    expect(
      (await adminClient.rpc('admit_sitting_entry', { p_entry_id: entry.id })).error,
    ).toBeNull()

    const omitted = await student.rpc('start_internal_exam_session', { p_code: code.code })
    expect(omitted.error?.message ?? `started ${JSON.stringify(omitted.data)}`).toMatch(
      /declaration_required/,
    )
    const explicitNull = await student.rpc('start_internal_exam_session', {
      p_code: code.code,
      p_declaration_version: null,
    })
    expect(explicitNull.error?.message ?? `started ${JSON.stringify(explicitNull.data)}`).toMatch(
      /declaration_required/,
    )
    expect(await consumedAt(admin, code.id)).toBeNull()
    expect(await liveSessionCount(admin, studentId)).toBe(0)

    // CONTROL: the mode-matched version starts and is recorded.
    const ok = await student.rpc('start_internal_exam_session', {
      p_code: code.code,
      p_declaration_version: 'remote-v1',
    })
    expect(ok.error).toBeNull()
    const started = (ok.data as StartedRow[] | null)?.[0]
    if (!started) throw new Error('no start row')
    await expectStartPayload(admin, orgId, subjectId, studentId, started)
    const { data: qs } = await admin
      .from('quiz_sessions')
      .select('declaration_version, declaration_accepted_at')
      .eq('id', started.session_id)
      .single()
    expect(qs?.declaration_version).toBe('remote-v1')
    expect(qs?.declaration_accepted_at).not.toBeNull()
    const { data: ev } = await admin
      .from('audit_events')
      .select('metadata')
      .eq('event_type', 'internal_exam.started')
      .eq('resource_id', started.session_id)
      .single()
    expect((ev?.metadata as { declaration_version?: string } | null)?.declaration_version).toBe(
      'remote-v1',
    )
  })
})
