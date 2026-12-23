/**
 * Red Team Spec: an invigilator-ended attempt leaks no answer key to its student (Vector PH, #1778)
 *
 * PH (answer-oracle): the student saves an answer on a running internal-exam attempt; an admin
 * ends it (misconduct, then technical on a second attempt) via end_internal_attempt. The student
 * then calls every own-session read that returns keys once a session has ended:
 * finish_quiz_session, complete_overdue_exam_session, get_report_correct_options,
 * get_report_answer_keys; and retries save_quiz_answer / check_quiz_answer.
 * Expected: no correct_option_id anywhere, no quiz_session_answers rows, no score; writes refused.
 * CONTROL: the same fixture without the end, finished by the student, returns the key for the
 * saved question from finish_quiz_session and get_report_correct_options.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; sessions carry MARKER in config.e2e_marker;
 * afterEach soft-deletes the tracked sessions, then cleanupSittingFixtures.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomCode } from '../helpers/code-gen'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  insertEntry,
  insertMarkedSubject,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_EN_MARKER, E2E_REDTEAM_NOTE_MARKER } from './helpers/seed-markers'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const STU = {
  email: 'redteam-endkey-s@lmsplus.local',
  password: 'redteam-endkey-s-2026!',
}
const SA_QNUM = `${E2E_REDTEAM_EN_MARKER} end-attempt-oracle short-answer`
const SA_CANONICAL = 'redteam-ph-canonical'
const DEVICE = '00000000-0000-4000-8000-0000000000f1'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

test.describe('Red Team: end_internal_attempt answer-key exposure (PH)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let student: SupabaseClient
  let orgId: string
  let studentId: string
  let q1: string
  let q2: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function runningAttempt(): Promise<string> {
    await clearOpenSessions(admin, studentId, 'end-attempt-answer-oracle')
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmontAdmin, track.adminId)
    track.sittingIds.push(sid)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: studentId, subjectId })
    const st = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(st.error, 'start').toBeNull()
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [q1, q2], e2e_marker: MARKER },
        total_questions: 2,
        time_limit_seconds: 3600,
        started_at: new Date(Date.now() - 60_000).toISOString(),
      })
      .select('id')
      .single()
    if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
    const sessionId = s.data.id as string
    sessionIds.push(sessionId)
    const c = await admin.from('internal_exam_codes').insert({
      code: randomCode(),
      organization_id: orgId,
      issued_by: track.adminId,
      sitting_entry_id: eid,
      student_id: studentId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    const saved = await save(sessionId)
    expect(saved.error, 'save while running').toBeNull()
    const savedSa = await saveShortAnswer(sessionId)
    expect(savedSa.error, 'save short_answer while running').toBeNull()
    return sessionId
  }

  const save = (sessionId: string) =>
    student.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: q1,
      p_answer: { selected_option_id: 'a' },
      p_time_spent_ms: 1000,
      p_device_id: DEVICE,
    })

  const saveShortAnswer = (sessionId: string) =>
    student.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: q2,
      p_answer: { response_text: SA_CANONICAL },
      p_time_spent_ms: 1000,
      p_device_id: DEVICE,
    })

  async function gradedRows(sessionId: string) {
    const { data, error } = await admin
      .from('quiz_session_answers')
      .select('question_id')
      .eq('session_id', sessionId)
    if (error) throw new Error(`answers: ${error.message}`)
    return data ?? []
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    track.adminId = a.adminUserId
    studentId = await upsertUser(admin, STU.email, STU.password, orgId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    student = await createAuthenticatedClient(STU.email, STU.password)
    const { data, error } = await admin
      .from('questions')
      .select('id')
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .order('id')
      .limit(1)
    if (error) throw new Error(`questions: ${error.message}`)
    if (!Array.isArray(data) || !data[0]) throw new Error('need 1 active MC question')
    q1 = data[0].id

    const swept = await admin
      .from('questions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('question_number', SA_QNUM)
      .is('deleted_at', null)
    if (swept.error) throw new Error(`sa sweep: ${swept.error.message}`)
    const fk = await admin
      .from('questions')
      .select('bank_id, topic_id, subtopic_id, created_by, subject_id')
      .eq('id', q1)
      .single()
    if (fk.error || !fk.data) throw new Error(`fk: ${fk.error?.message}`)
    const sa = await admin
      .from('questions')
      .insert({
        organization_id: orgId,
        bank_id: fk.data.bank_id,
        subject_id: fk.data.subject_id,
        topic_id: fk.data.topic_id,
        subtopic_id: fk.data.subtopic_id,
        created_by: fk.data.created_by,
        question_text: `${E2E_REDTEAM_EN_MARKER} end-attempt-oracle fixture`,
        explanation_text: 'Red-team fixture explanation.',
        difficulty: 'medium',
        status: 'active',
        options: [],
        correct_option_id: null,
        question_number: SA_QNUM,
        question_type: 'short_answer',
        canonical_answer: SA_CANONICAL,
        accepted_synonyms: [],
        dialog_template: null,
        blanks_config: [],
      })
      .select('id')
      .single()
    if (sa.error || !sa.data) throw new Error(`sa insert: ${sa.error?.message}`)
    q2 = sa.data.id
  })

  test.afterAll(async () => {
    if (!q2) return
    const { error } = await admin
      .from('questions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', q2)
    if (error) throw new Error(`sa cleanup: ${error.message}`)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const sess = sessionIds.splice(0)
    if (sess.length > 0) {
      try {
        const { data, error } = await admin
          .from('quiz_sessions')
          .update({ deleted_at: new Date().toISOString() })
          .in('id', sess)
          .is('deleted_at', null)
          .select('id')
        if (error) errors.push(`sessions: ${error.message}`)
        else if ((data?.length ?? 0) > 0) console.log(`cleanup sessions: ${data?.length} row(s)`)
      } catch (e) {
        errors.push(`sessions: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  for (const reason of ['misconduct', 'technical'] as const) {
    test(`PH: ${reason} end leaves the student no answer key`, async () => {
      const sessionId = await runningAttempt()
      const end = await egmontAdmin.rpc('end_internal_attempt', {
        p_session_id: sessionId,
        p_reason: reason,
        p_text: `${MARKER} PH ${reason}`,
      })
      expect(end.error, 'end').toBeNull()
      expect(end.data, 'end returns void').toBeNull()

      const fin = await student.rpc('finish_quiz_session', {
        p_session_id: sessionId,
        p_device_id: DEVICE,
      })
      expect(fin.error).toBeNull()
      if (!isRecord(fin.data)) throw new Error('finish: bad shape')
      expect(fin.data.results).toEqual([])
      expect(fin.data).toMatchObject({ correct_count: 0, score_percentage: null, passed: null })
      expect(JSON.stringify(fin.data)).not.toContain('correct_option_id')

      const overdue = await student.rpc('complete_overdue_exam_session', {
        p_session_id: sessionId,
      })
      expect(overdue.error).toBeNull()
      expect(overdue.data).toMatchObject({
        score_percentage: null,
        passed: null,
        answered_count: 0,
      })

      const keys = await student.rpc('get_report_correct_options', { p_session_id: sessionId })
      expect(keys.error).toBeNull()
      expect(keys.data).toEqual([])
      const akeys = await student.rpc('get_report_answer_keys', { p_session_id: sessionId })
      expect(akeys.error).toBeNull()
      expect(akeys.data).toEqual([])

      expect((await save(sessionId)).error?.message).toMatch(/session_ended/)
      const check = await student.rpc('check_quiz_answer', {
        p_question_id: q1,
        p_selected_option_id: 'a',
        p_session_id: sessionId,
        p_device_id: DEVICE,
      })
      expect(check.error?.message).toMatch(/session not found or not owned by this student/)
      expect(check.data).toBeNull()

      expect(await gradedRows(sessionId)).toEqual([])
    })
  }

  test('PH control: an unended attempt finished by the student returns the key', async () => {
    const sessionId = await runningAttempt()
    const fin = await student.rpc('finish_quiz_session', {
      p_session_id: sessionId,
      p_device_id: DEVICE,
    })
    expect(fin.error).toBeNull()
    if (!isRecord(fin.data) || !Array.isArray(fin.data.results)) throw new Error('finish: shape')
    expect(fin.data.results).toHaveLength(2)
    expect(fin.data.results).toContainEqual(
      expect.objectContaining({ question_id: q1, correct_option_id: expect.any(String) }),
    )
    const keys = await student.rpc('get_report_correct_options', { p_session_id: sessionId })
    expect(keys.error).toBeNull()
    expect(keys.data).toHaveLength(2)
    expect(keys.data).toEqual(
      expect.arrayContaining([
        { question_id: q1, correct_option_id: expect.any(String) },
        { question_id: q2, correct_option_id: null },
      ]),
    )
    const akeys = await student.rpc('get_report_answer_keys', { p_session_id: sessionId })
    expect(akeys.error).toBeNull()
    expect(akeys.data).toEqual([
      {
        question_id: q2,
        question_type: 'short_answer',
        blank_index: null,
        answer_key: SA_CANONICAL,
      },
    ])
    expect(await gradedRows(sessionId)).toHaveLength(2)
  })
})
