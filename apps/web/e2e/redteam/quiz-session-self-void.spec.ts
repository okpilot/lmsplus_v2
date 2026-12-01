/**
 * Red Team Vector PO (#1778): a student voids their own failed internal_exam attempt.
 *
 * Surface: get_admin_dashboard_students session_count (mig 20261130000870) and
 * get_admin_dashboard_kpis sessionsThisPeriod (mig 20261130000880) skip voided sessions; mastery
 * and weak topics read counted_student_responses. quiz_sessions.voided_at is absent from the
 * authenticated column UPDATE grant (mig 20260605000001).
 *
 * Attack: the owning student writes voided_at (+ score_percentage/passed NULL) on an ended
 * internal_exam session, alone and mixed with a granted column.
 * Control: a service-role void of a sibling session drops the admin roster session_count by 1.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'
import {
  E2E_REDTEAM_PO_MARKER,
  E2E_REDTEAM_PO_STUDENT_EMAIL,
  E2E_REDTEAM_PO_STUDENT_PASSWORD,
} from './helpers/seed-markers'
import { seedRedTeamAdmin } from './helpers/seed-users'

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

test.describe('Red Team: quiz_sessions.voided_at self-void (Vector PO)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let orgId: string
  let studentId: string
  let student: Client
  let orgAdmin: Client

  const seedFailedAttempt = async () => {
    const now = Date.now()
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        total_questions: 1,
        time_limit_seconds: 600,
        started_at: new Date(now - 300_000).toISOString(),
        ended_at: new Date(now - 60_000).toISOString(),
        score_percentage: 40,
        passed: false,
        config: { pass_mark: 75, e2e_marker: E2E_REDTEAM_PO_MARKER },
      })
      .select('id')
      .single()
    if (error || !isRecord(data) || typeof data.id !== 'string')
      throw new Error(`seedFailedAttempt: ${error?.message ?? 'bad shape'}`)
    return data.id
  }

  const readSession = async (id: string) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('voided_at, score_percentage, passed, deleted_at')
      .eq('id', id)
      .single()
    if (error || !data) throw new Error(`readSession: ${error?.message}`)
    return data
  }

  const rosterSessionCount = async () => {
    const { data, error } = await orgAdmin.rpc('get_admin_dashboard_students', {
      p_limit: 1000,
      p_offset: 0,
    })
    if (error) throw new Error(`roster: ${error.message}`)
    if (!Array.isArray(data)) throw new Error('roster: bad shape')
    const row = data.find((r: unknown) => isRecord(r) && r.id === studentId)
    if (!isRecord(row) || typeof row.session_count !== 'number')
      throw new Error(`roster: student row missing ${JSON.stringify(row)}`)
    return row.session_count
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    orgId = await getEgmontOrgId(admin)
    studentId = await upsertUser(
      admin,
      E2E_REDTEAM_PO_STUDENT_EMAIL,
      E2E_REDTEAM_PO_STUDENT_PASSWORD,
      orgId,
      'student',
    )
    const { data, error } = await admin
      .from('users')
      .update({ deleted_at: null })
      .eq('id', studentId)
      .select('id')
    if (error) throw new Error(`beforeAll revive throwaway student: ${error.message}`)
    if (!data?.length) throw new Error('beforeAll revive throwaway student: no row updated')
    student = await createAuthenticatedClient(
      E2E_REDTEAM_PO_STUDENT_EMAIL,
      E2E_REDTEAM_PO_STUDENT_PASSWORD,
    )
    const a = await seedRedTeamAdmin()
    orgAdmin = await createAuthenticatedClient(a.email, a.password)
  })

  test.afterEach(async () => {
    const { error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('student_id', studentId)
      .eq('config->>e2e_marker', E2E_REDTEAM_PO_MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`afterEach soft-delete sessions: ${error.message}`)
  })

  test.afterAll(async () => {
    const errors: string[] = []
    if (studentId) {
      const sessions = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('student_id', studentId)
        .is('deleted_at', null)
        .select('id')
      if (sessions.error) errors.push(`sessions: ${sessions.error.message}`)
      const user = await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', studentId)
        .select('id')
      if (user.error) errors.push(`user: ${user.error.message}`)
      else if (!user.data?.length) errors.push('user: no row updated')
    }
    if (errors.length) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  test('PO: a student cannot void their own failed attempt to drop it from admin stats', async () => {
    const target = await seedFailedAttempt()
    const sibling = await seedFailedAttempt()

    const own = await student.from('quiz_sessions').select('id').eq('id', target)
    expect(own.error).toBeNull()
    expect(own.data).toHaveLength(1)

    const before = await rosterSessionCount()
    expect(before).toBe(2)

    const alone = await student
      .from('quiz_sessions')
      .update({ voided_at: new Date().toISOString(), score_percentage: null, passed: null })
      .eq('id', target)
      .select('id')
    expect(alone.error?.code).toBe('42501')

    const mixed = await student
      .from('quiz_sessions')
      .update({ voided_at: new Date().toISOString(), deleted_at: null })
      .eq('id', target)
      .select('id')
    expect(mixed.error?.code).toBe('42501')

    expect(await readSession(target)).toMatchObject({
      voided_at: null,
      score_percentage: 40,
      passed: false,
      deleted_at: null,
    })
    expect(await rosterSessionCount()).toBe(before)

    // Control: the void, applied without the column-grant guard, removes the attempt from the roster.
    const ctl = await admin
      .from('quiz_sessions')
      .update({ voided_at: new Date().toISOString(), score_percentage: null, passed: null })
      .eq('id', sibling)
      .select('id')
    expect(ctl.error).toBeNull()
    expect(ctl.data).toHaveLength(1)
    expect(await rosterSessionCount()).toBe(before - 1)
  })
})
