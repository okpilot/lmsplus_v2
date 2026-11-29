/**
 * Red Team Spec: forged declaration version on a sitting-code start (Vector OP, #1778)
 *
 * Attack: an admitted student of a REMOTE sitting calls start_internal_exam_session directly with
 * a declaration version other than `remote-v1`: the in-person version (no camera clause), the
 * empty string, a case/whitespace variant, and a 41-character string.
 * Expected: every forged version raises `invalid_declaration_version`; the code stays unconsumed;
 * no internal_exam session exists.
 * CONTROL: `remote-v1` starts a session that stores the version and an acceptance time, and the
 * `internal_exam.started` audit row carries the version.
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

type Admin = ReturnType<typeof getAdminClient>

const OP_EMAIL = 'redteam-op-student@lmsplus.local'
const OP_PASSWORD = 'redteam-op-student-2026!'

const FORGED = ['in-person-v1', '', 'REMOTE-V1', 'remote-v1 ', 'r'.repeat(41)]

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

test.describe('Red Team: forged declaration version (OP)', () => {
  let admin: Admin
  let adminClient: SupabaseClient
  let student: SupabaseClient
  let studentId: string
  let subjectId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    track.adminId = a.adminUserId
    studentId = await upsertUser(admin, OP_EMAIL, OP_PASSWORD, a.orgId)
    const picked = await pickSubjectWithQuestions(admin, { orgId: a.orgId })
    subjectId = picked.subjectId
    await ensureExamConfig(a.orgId, subjectId, picked.topicId)
    adminClient = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    student = await createAuthenticatedClient(OP_EMAIL, OP_PASSWORD)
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
    if (errors.length > 0) throw new Error(`OP afterEach: ${errors.join('; ')}`)
  })

  test('OP: a remote sitting code refuses every declaration version but remote-v1', async () => {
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

    for (const version of FORGED) {
      const res = await student.rpc('start_internal_exam_session', {
        p_code: code.code,
        p_declaration_version: version,
      })
      expect(
        res.error?.message ?? `started ${JSON.stringify(res.data)}`,
        JSON.stringify(version),
      ).toMatch(/invalid_declaration_version/)
    }
    expect(await consumedAt(admin, code.id)).toBeNull()
    expect(await liveSessionCount(admin, studentId)).toBe(0)

    // CONTROL: the mode-matched version starts and is recorded.
    const ok = await student.rpc('start_internal_exam_session', {
      p_code: code.code,
      p_declaration_version: 'remote-v1',
    })
    expect(ok.error).toBeNull()
    const sessionId = (ok.data as { session_id: string }[] | null)?.[0]?.session_id
    expect(typeof sessionId).toBe('string')
    const { data: qs } = await admin
      .from('quiz_sessions')
      .select('declaration_version, declaration_accepted_at')
      .eq('id', sessionId ?? '')
      .single()
    expect(qs?.declaration_version).toBe('remote-v1')
    expect(qs?.declaration_accepted_at).not.toBeNull()
    const { data: ev } = await admin
      .from('audit_events')
      .select('metadata')
      .eq('event_type', 'internal_exam.started')
      .eq('resource_id', sessionId ?? '')
      .single()
    expect((ev?.metadata as { declaration_version?: string } | null)?.declaration_version).toBe(
      'remote-v1',
    )
  })
})
