/**
 * Red Team Spec: a removed-then-re-added sitting entry is not admitted (Vector OO, #1778)
 *
 * Attack: the invigilator admits an entry of an Open sitting; the admin removes the entry and
 * re-adds the same student x subject, then issues a fresh code. The student redeems the fresh
 * code through start_internal_exam_session, and the voided original code.
 * Expected: fresh code `not_admitted`, original code `code_voided`; no session; neither code consumed.
 * CONTROL: admit_sitting_entry on the re-added entry; the fresh code then starts a session.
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

interface StartedRow {
  session_id: string
  question_ids: string[]
  total_questions: number
  pass_mark: number
  time_limit_seconds: number
  started_at: string
}

async function expectStartPayload(
  admin: Admin,
  orgId: string,
  subjectId: string,
  studentId: string,
  started: StartedRow,
): Promise<void> {
  const { data: cfg, error: cfgErr } = await admin
    .from('exam_configs')
    .select('id, time_limit_seconds, total_questions, pass_mark')
    .eq('organization_id', orgId)
    .eq('subject_id', subjectId)
    .eq('enabled', true)
    .is('deleted_at', null)
    .single()
  expect(cfgErr).toBeNull()
  if (!cfg) throw new Error('no active exam config')
  expect(started.time_limit_seconds).toBe(cfg.time_limit_seconds)
  expect(started.total_questions).toBe(cfg.total_questions)
  expect(started.pass_mark).toBe(cfg.pass_mark)
  expect(started.question_ids).toHaveLength(cfg.total_questions)
  const { data: row, error: rowErr } = await admin
    .from('quiz_sessions')
    .select('config, student_id, started_at, total_questions, time_limit_seconds')
    .eq('id', started.session_id)
    .single()
  expect(rowErr).toBeNull()
  if (!row) throw new Error('no session row')
  const snap = row.config as { question_ids: string[]; exam_config_id: string; pass_mark: number }
  expect(snap.question_ids).toEqual(started.question_ids)
  expect(snap.exam_config_id).toBe(cfg.id)
  expect(snap.pass_mark).toBe(started.pass_mark)
  expect(row.total_questions).toBe(started.total_questions)
  expect(row.time_limit_seconds).toBe(started.time_limit_seconds)
  expect(row.student_id).toBe(studentId)
  expect(Date.parse(row.started_at as string)).toBe(Date.parse(started.started_at))
}

const OO_EMAIL = 'redteam-oo-student@lmsplus.local'
const OO_PASSWORD = 'redteam-oo-student-2026!'

async function liveEntry(admin: Admin, sittingId: string, userId: string) {
  const { data, error } = await admin
    .from('exam_sitting_entries')
    .select('id, admitted_at')
    .eq('sitting_id', sittingId)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .single()
  if (error || !data) throw new Error(`entry: ${error?.message}`)
  return data
}

async function liveCode(admin: Admin, entryId: string): Promise<{ id: string; code: string }> {
  const { data, error } = await admin
    .from('internal_exam_codes')
    .select('id, code')
    .eq('sitting_entry_id', entryId)
    .is('voided_at', null)
    .is('deleted_at', null)
    .single()
  if (error || !data) throw new Error(`code: ${error?.message}`)
  return data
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

test.describe('Red Team: re-added sitting entry admission (OO)', () => {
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
    studentId = await upsertUser(admin, OO_EMAIL, OO_PASSWORD, a.orgId)
    const picked = await pickSubjectWithQuestions(admin, { orgId: a.orgId })
    subjectId = picked.subjectId
    await ensureExamConfig(a.orgId, subjectId, picked.topicId)
    adminClient = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    student = await createAuthenticatedClient(OO_EMAIL, OO_PASSWORD)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('student_id', studentId)
        .eq('mode', 'internal_exam')
        .is('deleted_at', null)
        .select('id')
      if (error) throw new Error(`sessions: ${error.message}`)
      if (data?.length)
        console.warn(
          'afterEach soft-deleted sessions',
          data.map((r) => r.id),
        )
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`OO afterEach: ${errors.join('; ')}`)
  })

  test('OO: admission does not survive entry removal and re-add', async () => {
    const sittingId = await createSittingRpc(adminClient, track.adminId)
    track.sittingIds.push(sittingId)
    const cand = await adminClient.rpc('add_exam_sitting_candidates', {
      p_sitting_id: sittingId,
      p_user_ids: [studentId],
    })
    expect(cand.error).toBeNull()
    const add = { p_sitting_id: sittingId, p_user_ids: [studentId], p_subject_ids: [subjectId] }
    const ent = await adminClient.rpc('add_exam_sitting_entries', add)
    expect(ent.error).toBeNull()
    expect(ent.data?.[0]?.added, JSON.stringify(ent.data)).toBe(1)
    expect(
      (await adminClient.rpc('start_exam_sitting', { p_sitting_id: sittingId })).error,
    ).toBeNull()
    expect(
      (await adminClient.rpc('issue_sitting_exam_codes', { p_sitting_id: sittingId })).error,
    ).toBeNull()

    const first = await liveEntry(admin, sittingId, studentId)
    const firstCode = await liveCode(admin, first.id)
    expect(
      (await adminClient.rpc('admit_sitting_entry', { p_entry_id: first.id })).error,
    ).toBeNull()
    expect((await liveEntry(admin, sittingId, studentId)).admitted_at).not.toBeNull()

    const rm = await adminClient.rpc('remove_exam_sitting_entries', {
      p_sitting_id: sittingId,
      p_entry_ids: [first.id],
    })
    expect(rm.error).toBeNull()
    expect(rm.data?.[0]?.codes_voided).toBe(1)
    const re = await adminClient.rpc('add_exam_sitting_entries', add)
    expect(re.error).toBeNull()
    expect(re.data?.[0]?.added, JSON.stringify(re.data)).toBe(1)
    expect(
      (await adminClient.rpc('issue_sitting_exam_codes', { p_sitting_id: sittingId })).error,
    ).toBeNull()

    const second = await liveEntry(admin, sittingId, studentId)
    expect(second.id).not.toBe(first.id)
    expect(second.admitted_at).toBeNull()
    const secondCode = await liveCode(admin, second.id)
    expect(secondCode.id).not.toBe(firstCode.id)

    const fresh = await student.rpc('start_internal_exam_session', {
      p_code: secondCode.code,
      p_declaration_version: 'remote-v1',
    })
    expect(fresh.error?.message ?? `started ${JSON.stringify(fresh.data)}`).toMatch(/not_admitted/)
    const old = await student.rpc('start_internal_exam_session', {
      p_code: firstCode.code,
      p_declaration_version: 'remote-v1',
    })
    expect(old.error?.message ?? `started ${JSON.stringify(old.data)}`).toMatch(/code_voided/)
    expect(await consumedAt(admin, secondCode.id)).toBeNull()
    expect(await consumedAt(admin, firstCode.id)).toBeNull()
    expect(await liveSessionCount(admin, studentId)).toBe(0)

    // CONTROL: admitting the re-added entry lets the fresh code start.
    expect(
      (await adminClient.rpc('admit_sitting_entry', { p_entry_id: second.id })).error,
    ).toBeNull()
    const ok = await student.rpc('start_internal_exam_session', {
      p_code: secondCode.code,
      p_declaration_version: 'remote-v1',
    })
    expect(ok.error).toBeNull()
    expect(ok.data).toHaveLength(1)
    const started: StartedRow = ok.data[0]
    expect(typeof started.session_id).toBe('string')
    await expectStartPayload(admin, orgId, subjectId, studentId, started)
    expect(await consumedAt(admin, secondCode.id)).not.toBeNull()
    expect(await liveSessionCount(admin, studentId)).toBe(1)
  })
})
