/**
 * Red Team Spec: void_internal_exam_code grades a live attempt (#1781)
 *
 * NX (race): the student's finish_quiz_session and the admin's void_internal_exam_code race on
 * the same live attempt with all-correct saved progress. Both grade quiz_session_progress.
 * Expected: one ended_at transition; graded rows written once; exactly one terminal audit row;
 * a finish that loses replays the stored forced fail, never a pass.
 * NY (forced fail): an all-correct attempt voided by the admin stores the graded score with
 * passed=false; the student's finish afterwards replays passed=false and cannot re-grade.
 * CONTROL (NY): correct_count equals the saved answer count (> 0): grading did run.
 *
 * Hermetic: throwaway student; codes carry E2E_REDTEAM_CODE_PREFIX; afterEach soft-deletes the
 * tracked sessions and codes (cleanupFixtures, per-step accumulator).
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import { insertFixtureCode } from './helpers/audit-helpers'
import { cleanupFixtures, createFixtureTracker } from './helpers/cleanup'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { finishSeedSession, type SeedAnswer, saveSeedAnswers } from './helpers/finish-session'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { ensureExamConfig, pickSubjectWithQuestions } from './helpers/seed-quiz'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const NX_STUDENT_EMAIL = 'redteam-nx-void-race-student@lmsplus.local'
const NX_STUDENT_PASSWORD = 'redteam-nx-void-race-student-2026!'
const NX_REASON = '[E2E_REDTEAM_NX] void race probe'
const RACE_ROUNDS = 3

async function correctAnswers(admin: Admin, sessionId: string): Promise<SeedAnswer[]> {
  const { data: s, error } = await admin
    .from('quiz_sessions')
    .select('config')
    .eq('id', sessionId)
    .single()
  if (error || !s) throw new Error(`session: ${error?.message}`)
  const ids = (s.config as { question_ids?: unknown } | null)?.question_ids
  if (!Array.isArray(ids) || ids.length === 0) throw new Error('no question_ids')
  const { data: qs, error: qErr } = await admin
    .from('questions')
    .select('id, question_type, correct_option_id')
    .in('id', ids as string[])
  if (qErr || !Array.isArray(qs) || qs.length !== ids.length) {
    throw new Error(`questions: ${qErr?.message ?? qs?.length}`)
  }
  return qs.map((q) => {
    if (q.question_type !== 'multiple_choice' || typeof q.correct_option_id !== 'string') {
      throw new Error(`question ${q.id} is not a keyed MC question`)
    }
    return { question_id: q.id, answer: { selected_option_id: q.correct_option_id } }
  })
}

async function sessionState(admin: Admin, sessionId: string, codeId: string) {
  const { data: s, error } = await admin
    .from('quiz_sessions')
    .select('ended_at, passed, correct_count, score_percentage')
    .eq('id', sessionId)
    .single()
  if (error || !s) throw new Error(`state session: ${error?.message}`)
  const { data: c, error: cErr } = await admin
    .from('internal_exam_codes')
    .select('voided_at')
    .eq('id', codeId)
    .single()
  if (cErr || !c) throw new Error(`state code: ${cErr?.message}`)
  const count = async (table: 'quiz_session_answers' | 'student_responses') => {
    const { count: n, error: e } = await admin
      .from(table)
      .select('question_id', { count: 'exact', head: true })
      .eq('session_id', sessionId)
    if (e) throw new Error(`state ${table}: ${e.message}`)
    return n ?? 0
  }
  const { data: audits, error: aErr } = await admin
    .from('audit_events')
    .select('event_type, metadata')
    .eq('resource_type', 'quiz_session')
    .eq('resource_id', sessionId)
    .in('event_type', ['internal_exam.completed', 'internal_exam.expired'])
  if (aErr || !audits) throw new Error(`state audit: ${aErr?.message}`)
  return {
    ended: s.ended_at !== null,
    passed: s.passed,
    correct: s.correct_count,
    score: s.score_percentage === null ? null : Number(s.score_percentage),
    voided: c.voided_at !== null,
    answers: await count('quiz_session_answers'),
    responses: await count('student_responses'),
    terminalAudits: audits.map((a) => a.event_type),
  }
}

test.describe('Red Team: void of a live internal-exam attempt grades saved progress (NX, NY)', () => {
  let admin: Admin
  let adminClient: SupabaseClient
  let studentClient: SupabaseClient
  let studentId: string
  let orgId: string
  let subjectId: string
  let adminUserId: string
  const tracker = createFixtureTracker()

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    adminUserId = a.adminUserId
    studentId = await upsertUser(admin, NX_STUDENT_EMAIL, NX_STUDENT_PASSWORD, orgId)
    const picked = await pickSubjectWithQuestions(admin, { orgId })
    subjectId = picked.subjectId
    await ensureExamConfig(orgId, subjectId, picked.topicId)
    adminClient = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    studentClient = await createAuthenticatedClient(NX_STUDENT_EMAIL, NX_STUDENT_PASSWORD)
  })

  test.beforeEach(async () => {
    await clearOpenSessions(admin, studentId, 'NX')
  })

  test.afterEach(async () => {
    await cleanupFixtures(admin, tracker)
  })

  async function startAnsweredAttempt() {
    const { codeId, code } = await insertFixtureCode(
      admin,
      { orgId, subjectId, studentId, issuedBy: adminUserId },
      tracker.codes,
    )
    const { data, error } = await studentClient.rpc('start_internal_exam_session', {
      p_code: code,
    })
    if (error) throw new Error(`start: ${error.message}`)
    const sessionId = (data as Array<{ session_id: string }> | null)?.[0]?.session_id
    if (!sessionId) throw new Error('start returned no session_id')
    tracker.sessions.add(sessionId)
    const answers = await correctAnswers(admin, sessionId)
    await saveSeedAnswers(studentClient, sessionId, answers)
    return { codeId, sessionId, n: answers.length }
  }

  test('NX: concurrent finish and void grade once and never leave a pass on a voided attempt', async () => {
    for (let round = 0; round < RACE_ROUNDS; round++) {
      const { codeId, sessionId, n } = await startAnsweredAttempt()
      const before = await sessionState(admin, sessionId, codeId)
      expect(before).toMatchObject({ ended: false, voided: false, answers: 0, responses: 0 })

      const [fin, vd] = await Promise.all([
        finishSeedSession(studentClient, sessionId),
        adminClient.rpc('void_internal_exam_code', { p_code_id: codeId, p_reason: NX_REASON }),
      ])
      const after = await sessionState(admin, sessionId, codeId)
      expect(after.ended).toBe(true)
      expect(after.answers).toBe(n)
      expect(after.responses).toBe(n)
      expect(after.correct).toBe(n)
      expect(after.terminalAudits).toHaveLength(1)
      expect(fin.error, JSON.stringify(fin)).toBeNull()
      const finPassed = (fin.data as { passed?: unknown } | null)?.passed

      if (vd.error) {
        // Finish won: void refused, code untouched, the pass stands.
        expect(vd.error.message).toMatch(/cannot_void_finished_attempt/)
        expect(after).toMatchObject({ voided: false, passed: true, score: 100 })
        expect(after.terminalAudits).toEqual(['internal_exam.completed'])
        expect(finPassed).toBe(true)
      } else {
        // Void won: forced fail stored; a finish that lost the race replays it.
        expect(vd.data).toEqual([{ code_id: codeId, session_id: sessionId, session_ended: true }])
        expect(after).toMatchObject({ voided: true, passed: false, score: 100 })
        expect(after.terminalAudits).toEqual(['internal_exam.expired'])
        expect(finPassed).toBe(false)
      }
      await cleanupFixtures(admin, tracker)
    }
  })

  test('NY: a voided all-correct attempt stays failed and the student cannot re-grade it', async () => {
    const { codeId, sessionId, n } = await startAnsweredAttempt()
    expect(n).toBeGreaterThan(0)

    const vd = await adminClient.rpc('void_internal_exam_code', {
      p_code_id: codeId,
      p_reason: NX_REASON,
    })
    expect(vd.error).toBeNull()
    expect(vd.data).toEqual([{ code_id: codeId, session_id: sessionId, session_ended: true }])

    // CONTROL: grading ran — every saved answer is a graded, correct row.
    const voided = await sessionState(admin, sessionId, codeId)
    expect(voided).toEqual({
      ended: true,
      passed: false,
      correct: n,
      score: 100,
      voided: true,
      answers: n,
      responses: n,
      terminalAudits: ['internal_exam.expired'],
    })

    const save = await studentClient.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: (await correctAnswers(admin, sessionId))[0]?.question_id,
      p_answer: { selected_option_id: 'a' },
      p_time_spent_ms: 1,
      p_device_id: '11111111-1111-4111-8111-111111111111',
    })
    expect(save.error?.message ?? 'no error').toMatch(/session_ended/)

    const fin = await finishSeedSession(studentClient, sessionId)
    expect(fin.error).toBeNull()
    expect(fin.data).toMatchObject({ passed: false, correct_count: n })
    expect(await sessionState(admin, sessionId, codeId)).toEqual(voided)
  })
})
