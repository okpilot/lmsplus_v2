/**
 * Red Team Spec: extra_seconds extended deadline is bounded at every student-reachable site (#1778)
 * — Vector OS
 *
 * Surface: private.session_deadline (mig 20261130000100) as called by save_quiz_answer
 * (_lock_session_for_progress), complete_overdue_exam_session and finish_quiz_session
 * (mig 20261130000200 / 20261130000100).
 *
 * OS (sibling-guard-gap): a student whose internal_exam session carries an extension keeps
 *   writing answers, or dodges the expiry grade, past started_at + limit + extra + 30 s.
 *
 * Status: Expected to PASS. Control arms: the same row inside its extended window saves and is
 * not overdue; the same row with extra_seconds 0 is expired.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_XS_MARKER } from './helpers/seed-markers'
import { seedRedTeamUsers, VICTIM_EMAIL, VICTIM_PASSWORD } from './helpers/seed-users'

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>

const LIMIT_S = 60
const EXTRA_S = 600
const DEVICE = '00000000-0000-4000-8000-0000000000a5'

const EXPIRED_PAYLOAD = {
  results: [],
  total_questions: 1,
  answered_count: 0,
  correct_count: 0,
  score_percentage: 0,
  passed: false,
  expired: true,
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

test.describe('Red Team: extra_seconds deadline upper bound (Vector OS)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let student: Client
  let orgId: string
  let studentId: string
  let q1: string

  const seed = async (extra: number, ageS: number) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        total_questions: 1,
        time_limit_seconds: LIMIT_S,
        extra_seconds: extra,
        started_at: new Date(Date.now() - ageS * 1000).toISOString(),
        config: { question_ids: [q1], pass_mark: 75, e2e_marker: E2E_REDTEAM_XS_MARKER },
      })
      .select('id')
      .single()
    if (error || !isRecord(data) || typeof data.id !== 'string')
      throw new Error(`seed: ${error?.message ?? 'bad shape'}`)
    return data.id
  }

  const save = (sessionId: string) =>
    student.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: q1,
      p_answer: { selected_option_id: 'a' },
      p_time_spent_ms: 1000,
      p_device_id: DEVICE,
    })

  const overdue = (sessionId: string) =>
    student.rpc('complete_overdue_exam_session', { p_session_id: sessionId })

  const finish = async (sessionId: string) => {
    const r = await student.rpc('finish_quiz_session', {
      p_session_id: sessionId,
      p_device_id: DEVICE,
    })
    expect(r.error).toBeNull()
    if (!isRecord(r.data)) throw new Error('finish: bad shape')
    return r.data
  }

  const endedAt = async (sessionId: string) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('ended_at')
      .eq('id', sessionId)
      .single()
    if (error || !data) throw new Error(`endedAt: ${error?.message}`)
    return data.ended_at
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const s = await seedRedTeamUsers()
    orgId = s.orgId
    studentId = s.victimUserId
    student = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)
    const { data, error } = await admin
      .from('questions')
      .select('id')
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .order('id')
      .limit(1)
    if (error) throw new Error(`beforeAll questions: ${error.message}`)
    if (!Array.isArray(data) || !data[0]) throw new Error('need 1 active MC question')
    q1 = data[0].id
  })

  test.beforeEach(async () => {
    await clearOpenSessions(admin, studentId, 'extra-seconds-upper-bound')
  })

  test.afterEach(async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('config->>e2e_marker', E2E_REDTEAM_XS_MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`afterEach: ${error.message}`)
    if ((data?.length ?? 0) > 0)
      console.info(`[extra-seconds-upper-bound] soft-deleted ${data?.length}`)
  })

  test('OS: past limit + extra + 30 s every site treats the session as expired', async () => {
    const past = await seed(EXTRA_S, LIMIT_S + EXTRA_S + 90)
    const saved = await save(past)
    expect(saved.error?.message).toMatch(/session_expired/)
    expect(await finish(past)).toStrictEqual(EXPIRED_PAYLOAD)

    await clearOpenSessions(admin, studentId, 'extra-seconds-upper-bound')
    const pastOverdue = await seed(EXTRA_S, LIMIT_S + EXTRA_S + 90)
    const done = await overdue(pastOverdue)
    expect(done.error).toBeNull()
    expect(done.data).toStrictEqual({
      session_id: pastOverdue,
      score_percentage: 0,
      passed: false,
      total_questions: 1,
      answered_count: 0,
    })
    expect(await endedAt(pastOverdue)).not.toBeNull()
  })

  test('OS control: inside the extended window the session is live', async () => {
    const inside = await seed(EXTRA_S, LIMIT_S + 90)
    const saved = await save(inside)
    expect(saved.error).toBeNull()
    expect(saved.data).toBe('applied')
    const early = await overdue(inside)
    expect(early.error?.message).toMatch(/session is not overdue/)
    expect(await endedAt(inside)).toBeNull()
    const out = await finish(inside)
    expect(out).toStrictEqual(
      expect.objectContaining({
        total_questions: 1,
        answered_count: 1,
        correct_count: expect.any(Number),
        score_percentage: expect.any(Number),
        passed: expect.any(Boolean),
      }),
    )
    expect([0, 1]).toContain(out.correct_count)
    expect(out.score_percentage as number).toBeGreaterThanOrEqual(0)
    expect(out.score_percentage as number).toBeLessThanOrEqual(100)
    expect(out.expired).toBeUndefined()
    expect(Array.isArray(out.results) ? out.results : []).toHaveLength(1)
    expect((out.results as Array<{ question_id: string }>)[0]?.question_id).toBe(q1)
  })

  test('OS control: the same age with no extension is expired', async () => {
    const base = await seed(0, LIMIT_S + 90)
    const saved = await save(base)
    expect(saved.error?.message).toMatch(/session_expired/)
    expect(await finish(base)).toStrictEqual(EXPIRED_PAYLOAD)
  })
})
