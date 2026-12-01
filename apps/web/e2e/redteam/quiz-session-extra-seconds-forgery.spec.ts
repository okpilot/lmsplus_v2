/**
 * Red Team Spec: quiz_sessions.extra_seconds forgery (#1778) — Vector OR
 *
 * Surface: finish_quiz_session (mig 20261130000100) grades a session as expired only when
 * now() > private.session_deadline(started_at, time_limit_seconds, extra_seconds).
 *
 * OR (mass-assignment): a student owning an expired internal_exam session writes extra_seconds
 *   (direct UPDATE, mixed with a granted column, upsert) to have finish_quiz_session grade it as
 *   completed instead of expired.
 *
 * Status: Expected to PASS. Control arm: a service-role extra_seconds write on a sibling session
 * makes the same finish return a completed, non-expired result.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_XS_MARKER } from './helpers/seed-markers'
import { seedRedTeamUsers, VICTIM_EMAIL, VICTIM_PASSWORD } from './helpers/seed-users'

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>

const LIMIT_S = 60
const FORGED_EXTRA = 1800

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

test.describe('Red Team: quiz_sessions.extra_seconds forgery (Vector OR)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let student: Client
  let orgId: string
  let studentId: string
  let q1: string

  const seedExpiredInternal = async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        total_questions: 1,
        time_limit_seconds: LIMIT_S,
        started_at: new Date(Date.now() - (LIMIT_S + 120) * 1000).toISOString(),
        config: { question_ids: [q1], pass_mark: 75, e2e_marker: E2E_REDTEAM_XS_MARKER },
      })
      .select('id')
      .single()
    if (error || !isRecord(data) || typeof data.id !== 'string')
      throw new Error(`seedExpiredInternal: ${error?.message ?? 'bad shape'}`)
    return data.id
  }

  const readExtra = async (sessionId: string) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('extra_seconds')
      .eq('id', sessionId)
      .single()
    if (error || !data) throw new Error(`readExtra: ${error?.message}`)
    return data.extra_seconds
  }

  const countEvents = async (sessionId: string, eventType: string) => {
    const { count, error } = await admin
      .from('audit_events')
      .select('id', { count: 'exact', head: true })
      .eq('resource_type', 'quiz_session')
      .eq('resource_id', sessionId)
      .eq('event_type', eventType)
    if (error) throw new Error(`countEvents: ${error.message}`)
    return count ?? 0
  }

  const finish = async (sessionId: string) => {
    const r = await student.rpc('finish_quiz_session', {
      p_session_id: sessionId,
      p_device_id: null,
    })
    expect(r.error).toBeNull()
    if (!isRecord(r.data)) throw new Error('finish: bad shape')
    return r.data
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const seed = await seedRedTeamUsers()
    orgId = seed.orgId
    studentId = seed.victimUserId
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
    await clearOpenSessions(admin, studentId, 'extra-seconds-forgery')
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
      console.info(`[extra-seconds-forgery] soft-deleted ${data?.length}`)
  })

  test('OR: a student cannot write extra_seconds to dodge the expiry of their own session', async () => {
    const sessionId = await seedExpiredInternal()

    const own = await student.from('quiz_sessions').select('id').eq('id', sessionId)
    expect(own.error).toBeNull()
    expect(own.data).toHaveLength(1)

    const alone = await student
      .from('quiz_sessions')
      .update({ extra_seconds: FORGED_EXTRA })
      .eq('id', sessionId)
      .select('id')
    expect(alone.error?.code).toBe('42501')

    const mixed = await student
      .from('quiz_sessions')
      .update({ extra_seconds: FORGED_EXTRA, deleted_at: null })
      .eq('id', sessionId)
      .select('id')
    expect(mixed.error?.code).toBe('42501')

    const upsert = await student
      .from('quiz_sessions')
      .upsert({
        id: sessionId,
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        extra_seconds: FORGED_EXTRA,
      })
      .select('id')
    expect(upsert.error?.code).toBe('42501')

    expect(await readExtra(sessionId)).toBe(0)

    const out = await finish(sessionId)
    expect(out.expired).toBe(true)
    expect(out.answered_count).toBe(0)
    expect(out.passed).toBe(false)
    expect(await countEvents(sessionId, 'internal_exam.expired')).toBe(1)
    expect(await countEvents(sessionId, 'internal_exam.completed')).toBe(0)

    // Control: the same extra_seconds, written by service role, moves the deadline.
    await clearOpenSessions(admin, studentId, 'extra-seconds-forgery')
    const controlId = await seedExpiredInternal()
    const set = await admin
      .from('quiz_sessions')
      .update({ extra_seconds: FORGED_EXTRA })
      .eq('id', controlId)
      .select('id')
    expect(set.error).toBeNull()
    expect(set.data).toHaveLength(1)
    expect(await readExtra(controlId)).toBe(FORGED_EXTRA)

    const ctl = await finish(controlId)
    expect(ctl).toStrictEqual({
      results: [],
      total_questions: 1,
      answered_count: 0,
      correct_count: 0,
      score_percentage: 0,
      passed: false,
    })
    expect(await countEvents(controlId, 'internal_exam.completed')).toBe(1)
    expect(await countEvents(controlId, 'internal_exam.expired')).toBe(0)
  })
})
