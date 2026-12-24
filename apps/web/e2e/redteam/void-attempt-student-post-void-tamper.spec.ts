/**
 * Red Team Spec: a voided internal-exam attempt stays void (Vector NX, #1781).
 *
 * Owner student, after an admin void_internal_exam_code on the live attempt:
 *  - finish_quiz_session and complete_overdue_exam_session write no score/passed
 *  - PostgREST UPDATE of voided_at / ended_at → 42501, row unchanged
 *  - a session voided by void_internal_exam_code has no finalized answers, so get_report_correct_options returns no key
 * Control arm: an un-voided live attempt finished by the same student IS graded
 * (score_percentage and passed non-null).
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_CODE_PREFIX } from './helpers/seed-markers'
import { ensureExamConfig, pickSubjectWithQuestions } from './helpers/seed-quiz'
import {
  seedRedTeamAdmin,
  seedRedTeamUsers,
  VICTIM_EMAIL,
  VICTIM_PASSWORD,
} from './helpers/seed-users'

const MARKER = `${E2E_REDTEAM_CODE_PREFIX}NX`

type Admin = ReturnType<typeof getAdminClient>
type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>

const ROW_COLS = 'ended_at, voided_at, score_percentage, passed, correct_count'

test.describe('Red Team: voided internal-exam attempt stays void for its owner (Vector NX)', () => {
  let admin: Admin
  let adminClient: Client
  let student: Client
  let adminUserId: string
  let victimUserId: string
  let orgId: string
  let subjectId: string
  let questionId: string
  let correctOptionId: string
  let explanationText: string | null
  let explanationImageUrl: string | null

  const createdCodeIds = new Set<string>()
  const createdSessionIds = new Set<string>()

  test.beforeAll(async () => {
    admin = getAdminClient()
    const seed = await seedRedTeamUsers()
    victimUserId = seed.victimUserId
    orgId = seed.orgId
    const a = await seedRedTeamAdmin()
    adminUserId = a.adminUserId
    adminClient = await createAuthenticatedClient(a.email, a.password)
    student = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)
    const picked = await pickSubjectWithQuestions(admin, { orgId })
    subjectId = picked.subjectId
    await ensureExamConfig(orgId, subjectId, picked.topicId)
    const { data: qrows, error: qerr } = await admin
      .from('questions')
      .select('id, correct_option_id, explanation_text, explanation_image_url')
      .eq('organization_id', orgId)
      .eq('subject_id', subjectId)
      .eq('status', 'active')
      .is('deleted_at', null)
      .not('correct_option_id', 'is', null)
      .limit(1)
    if (qerr || !qrows?.[0]?.correct_option_id) throw new Error(`pick question: ${qerr?.message}`)
    questionId = qrows[0].id
    correctOptionId = qrows[0].correct_option_id
    explanationText = qrows[0].explanation_text
    explanationImageUrl = qrows[0].explanation_image_url
  })

  test.afterEach(async () => {
    const errors: string[] = []
    if (createdSessionIds.size > 0) {
      const { error } = await admin
        .from('quiz_session_progress')
        .delete()
        .in('session_id', Array.from(createdSessionIds))
        .select('session_id')
      if (error) errors.push(`afterEach progress teardown: ${error.message}`)
    }
    const now = new Date().toISOString()
    const steps: Array<[string, Set<string>]> = [
      ['internal_exam_codes', createdCodeIds],
      ['quiz_sessions', createdSessionIds],
    ]
    for (const [table, ids] of steps) {
      if (ids.size === 0) continue
      try {
        const { error } = await admin
          .from(table)
          .update({ deleted_at: now })
          .in('id', Array.from(ids))
          .is('deleted_at', null)
        if (error) throw new Error(`afterEach soft-delete ${table}: ${error.message}`)
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      } finally {
        ids.clear()
      }
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  async function liveSession(): Promise<string> {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: victimUserId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { question_ids: [questionId], pass_mark: 75 },
        total_questions: 1,
        time_limit_seconds: 600,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`liveSession: ${error?.message}`)
    createdSessionIds.add(data.id)
    return data.id
  }

  async function saveAnswer(sessionId: string): Promise<void> {
    const { data, error } = await admin
      .from('quiz_session_progress')
      .insert({
        session_id: sessionId,
        question_id: questionId,
        student_id: victimUserId,
        answer: { selected_option_id: correctOptionId },
        time_spent_ms: 1000,
        answered_at: new Date().toISOString(),
      })
      .select('session_id')
    if (error || data?.length !== 1) throw new Error(`saveAnswer: ${error?.message}`)
  }

  async function progressCount(sessionId: string): Promise<number> {
    const { count, error } = await admin
      .from('quiz_session_progress')
      .select('question_id', { count: 'exact', head: true })
      .eq('session_id', sessionId)
    if (error) throw new Error(`progressCount: ${error.message}`)
    return count ?? 0
  }

  async function consumedCode(sessionId: string): Promise<string> {
    const suffix = crypto.randomUUID().replace(/-/g, '').toUpperCase().slice(0, 6)
    const { data, error } = await admin
      .from('internal_exam_codes')
      .insert({
        code: `${MARKER}${suffix.replace(/[^A-Z2-9]/g, 'A')}`,
        subject_id: subjectId,
        student_id: victimUserId,
        issued_by: adminUserId,
        organization_id: orgId,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        consumed_at: new Date().toISOString(),
        consumed_session_id: sessionId,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`consumedCode: ${error?.message}`)
    createdCodeIds.add(data.id)
    return data.id
  }

  async function row(id: string) {
    const { data, error } = await admin.from('quiz_sessions').select(ROW_COLS).eq('id', id).single()
    if (error || !data) throw new Error(`row: ${error?.message}`)
    return data
  }

  test('owner cannot grade, un-void or read answer keys of a voided attempt; an un-voided attempt is graded', async () => {
    const voidedId = await liveSession()
    await saveAnswer(voidedId)
    expect(await progressCount(voidedId)).toBe(1)
    const codeId = await consumedCode(voidedId)
    const v = await adminClient.rpc('void_internal_exam_code', {
      p_code_id: codeId,
      p_reason: 'NX misconduct',
    })
    expect(v.error).toBeNull()
    expect(v.data).toEqual([{ code_id: codeId, session_id: voidedId, session_ended: true }])

    const before = await row(voidedId)
    expect(before.voided_at).not.toBeNull()
    expect(before.score_percentage).toBeNull()
    expect(before.passed).toBeNull()

    const fin = await student.rpc('finish_quiz_session', {
      p_session_id: voidedId,
      p_device_id: crypto.randomUUID(),
    })
    expect(fin.error).toBeNull()
    expect(fin.data).toEqual({
      results: [],
      total_questions: 1,
      answered_count: 0,
      correct_count: 0,
      score_percentage: null,
      passed: null,
      expired: true,
    })
    expect(await row(voidedId)).toEqual(before)

    const overdue = await student.rpc('complete_overdue_exam_session', { p_session_id: voidedId })
    expect(overdue.error).toBeNull()
    expect(overdue.data).toEqual({
      session_id: voidedId,
      score_percentage: null,
      passed: null,
      total_questions: 1,
      answered_count: 0,
    })
    expect(await row(voidedId)).toEqual(before)
    expect(await progressCount(voidedId)).toBe(1)

    const unvoid = await student
      .from('quiz_sessions')
      .update({ voided_at: null })
      .eq('id', voidedId)
    expect(unvoid.error?.code).toBe('42501')
    const reopen = await student.from('quiz_sessions').update({ ended_at: null }).eq('id', voidedId)
    expect(reopen.error?.code).toBe('42501')
    expect(await row(voidedId)).toEqual(before)

    const key = await admin
      .from('questions')
      .select('correct_option_id')
      .eq('id', questionId)
      .single()
    expect(key.error).toBeNull()
    expect(key.data?.correct_option_id).toBe(correctOptionId)
    const { count: finalized, error: finalizedErr } = await admin
      .from('quiz_session_answers')
      .select('question_id', { count: 'exact', head: true })
      .eq('session_id', voidedId)
    expect(finalizedErr).toBeNull()
    expect(finalized).toBe(0)
    const keys = await student.rpc('get_report_correct_options', { p_session_id: voidedId })
    expect(keys.error).toBeNull()
    expect(keys.data).toEqual([])

    // Control arm: same student, same finish path, no void → graded.
    const liveId = await liveSession()
    await saveAnswer(liveId)
    const ctl = await student.rpc('finish_quiz_session', {
      p_session_id: liveId,
      p_device_id: crypto.randomUUID(),
    })
    expect(ctl.error).toBeNull()
    expect(ctl.data.results).toEqual([
      {
        question_id: questionId,
        is_correct: true,
        correct_option_id: correctOptionId,
        explanation_text: explanationText,
        explanation_image_url: explanationImageUrl,
      },
    ])
    expect(ctl.data).toMatchObject({
      total_questions: 1,
      answered_count: 1,
      correct_count: 1,
      score_percentage: 100,
      passed: true,
    })
    const graded = await row(liveId)
    expect(graded.ended_at).not.toBeNull()
    expect(graded.voided_at).toBeNull()
    expect(graded.score_percentage).toBe(100)
    expect(graded.passed).toBe(true)
    expect(graded.correct_count).toBe(1)
  })
})
