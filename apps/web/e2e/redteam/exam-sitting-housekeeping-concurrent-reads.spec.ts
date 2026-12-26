/**
 * Red Team Spec: housekeeping of concurrent staff reads (Vector TS, #2306)
 *
 * Surface: get_exam_sitting_summary, get_invigilation_sitting and list_invigilation_roster write
 * housekeeping (R-ENTRY-03). get_exam_sitting_summary and get_invigilation_sitting settle an overdue
 * attempt. All three remove the entry of a student who passed elsewhere and void the unused code.
 *
 * TS (race): an admin and the invigilator send the three reads at the same time, many times.
 *   Expected: one event for each change, and a later read changes no result.
 *   CONTROL: a second overdue attempt that comes later is settled by the next read.
 *
 * Status: Expected to PASS.
 * Hermetic: sessions carry `config.e2e_marker` = MARKER; afterEach soft-deletes them, then
 * cleanupSittingFixtures.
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
import { E2E_REDTEAM_HOUSEKEEPING_RACE_MARKER as MARKER } from './helpers/seed-markers'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

const USER = 'redteam-housekeeping-race'
const LIMIT_S = 600
const OVERDUE_S = LIMIT_S + 30 + 300
const ROUNDS = 5
const cred = (k: string) => ({
  email: `${USER}-${k}@lmsplus.local`,
  password: `${USER}-${k}-2026!`,
})
const INS = cred('i')

test.describe('Red Team: housekeeping of concurrent staff reads (TS)', () => {
  test.setTimeout(180_000)

  let admin: ReturnType<typeof getAdminClient>
  let orgAdmin: SupabaseClient
  let invigilator: SupabaseClient
  let orgId: string
  let invigilatorId: string
  const students = { overdue: '', passed: '', later: '' }
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function insertSession(
    studentId: string,
    subjectId: string,
    result: { ended_at?: string; passed?: boolean; score_percentage?: number } = {},
  ) {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [], e2e_marker: MARKER },
        total_questions: 0,
        time_limit_seconds: LIMIT_S,
        started_at: new Date(Date.now() - OVERDUE_S * 1000).toISOString(),
        ...result,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`session: ${error?.message}`)
    sessionIds.push(data.id)
    return data.id
  }

  /** An entry with a code. With a session, the code is used; without one, it is not. */
  async function insertEntryWithCode(
    sittingId: string,
    userId: string,
    subjectId: string,
    sessionId?: string,
  ) {
    const entryId = await insertEntry(admin, { orgId, sittingId, userId, subjectId })
    const { data, error } = await admin
      .from('internal_exam_codes')
      .insert({
        code: randomCode(),
        organization_id: orgId,
        issued_by: track.adminId,
        sitting_entry_id: entryId,
        student_id: userId,
        subject_id: subjectId,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        consumed_at: sessionId ? new Date().toISOString() : null,
        consumed_session_id: sessionId ?? null,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`code: ${error?.message}`)
    return { entryId, codeId: data.id }
  }

  const staffReads = (sittingId: string) => [
    orgAdmin.rpc('get_exam_sitting_summary', { p_sitting_id: sittingId }),
    invigilator.rpc('get_invigilation_sitting', { p_sitting_id: sittingId }),
    invigilator.rpc('list_invigilation_roster', {
      p_sitting_id: sittingId,
      p_limit: 50,
      p_offset: 0,
    }),
  ]

  /** The metadata of the events of one type on one resource. */
  async function events(eventType: string, resourceId: string) {
    const { data, error } = await admin
      .from('audit_events')
      .select('metadata')
      .eq('event_type', eventType)
      .eq('resource_id', resourceId)
    if (error) throw new Error(`audit_events: ${error.message}`)
    return data.map((row) => row.metadata)
  }

  async function resultOf(sessionId: string) {
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('ended_at, score_percentage, passed')
      .eq('id', sessionId)
      .single()
    if (error) throw new Error(`session: ${error.message}`)
    return data
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const seeded = await seedRedTeamAdmin()
    orgId = seeded.orgId
    track.adminId = seeded.adminUserId
    invigilatorId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    for (const key of ['overdue', 'passed', 'later'] as const) {
      students[key] = await upsertUser(admin, cred(key).email, cred(key).password, orgId)
    }
    orgAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    invigilator = await createAuthenticatedClient(INS.email, INS.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', sessionIds.splice(0))
      .eq('config->>e2e_marker', MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) errors.push(`sessions: ${error.message}`)
    else if (data.length > 0) console.log(`cleanup sessions: ${data.length} row(s)`)
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('TS: staff reads at the same time write each housekeeping change once', async () => {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sittingId = await createSittingRpc(orgAdmin, invigilatorId)
    track.sittingIds.push(sittingId)
    const started = await orgAdmin.rpc('start_exam_sitting', { p_sitting_id: sittingId })
    expect(started.error).toBeNull()

    const overdue = await insertSession(students.overdue, subjectId)
    await insertEntryWithCode(sittingId, students.overdue, subjectId, overdue)
    const passing = await insertSession(students.passed, subjectId, {
      ended_at: new Date(Date.now() - 60_000).toISOString(),
      passed: true,
      score_percentage: 90,
    })
    const removed = await insertEntryWithCode(sittingId, students.passed, subjectId)

    // Nothing is settled or removed before the reads.
    expect((await resultOf(overdue)).ended_at).toBeNull()
    expect(await events('internal_exam.expired', overdue)).toEqual([])
    expect(await events('exam_sitting.entry_auto_removed', sittingId)).toEqual([])
    expect(await events('internal_exam.code_voided', removed.codeId)).toEqual([])

    const answers = await Promise.all(
      Array.from({ length: ROUNDS }, () => staffReads(sittingId)).flat(),
    )
    expect(answers.map((answer) => answer.error)).toEqual(Array(ROUNDS * 3).fill(null))

    const settled = await resultOf(overdue)
    expect(settled).toMatchObject({ score_percentage: 0, passed: false })
    expect(settled.ended_at).not.toBeNull()

    const expectOneEventEach = async () => {
      expect(await events('internal_exam.expired', overdue)).toEqual([
        expect.objectContaining({ automatic: true, reason: 'overdue_zero_answers', score: 0 }),
      ])
      expect(await events('exam_sitting.entry_auto_removed', sittingId)).toEqual([
        expect.objectContaining({ entry_id: removed.entryId, passing_session_id: passing }),
      ])
      expect(await events('internal_exam.code_voided', removed.codeId)).toEqual([
        expect.objectContaining({ reason: 'passed_elsewhere', entry_id: removed.entryId }),
      ])
    }
    await expectOneEventEach()

    // CONTROL: the reads still write, so a new overdue attempt is settled by the next ones.
    const later = await insertSession(students.later, subjectId)
    await insertEntryWithCode(sittingId, students.later, subjectId, later)
    const next = await Promise.all(staffReads(sittingId))
    expect(next.map((answer) => answer.error)).toEqual([null, null, null])
    expect((await resultOf(later)).ended_at).not.toBeNull()
    expect(await events('internal_exam.expired', later)).toHaveLength(1)

    // The later reads change no earlier result and write no second event.
    expect(await resultOf(overdue)).toEqual(settled)
    await expectOneEventEach()
  })
})
