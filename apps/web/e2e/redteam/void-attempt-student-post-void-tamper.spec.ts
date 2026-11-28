/**
 * Red Team Spec: a voided internal-exam attempt stays void (Vector NX, #1781).
 *
 * Owner student, after an admin void_internal_exam_code on the live attempt:
 *  - finish_quiz_session and complete_overdue_exam_session write no score/passed
 *  - PostgREST UPDATE of voided_at / ended_at → 42501, row unchanged
 *  - get_report_correct_options returns no answer key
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
  })

  test.afterEach(async () => {
    const errors: string[] = []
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
        config: { question_ids: [], pass_mark: 75 },
        total_questions: 1,
        time_limit_seconds: 600,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`liveSession: ${error?.message}`)
    createdSessionIds.add(data.id)
    return data.id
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
    const codeId = await consumedCode(voidedId)
    const v = await adminClient.rpc('void_internal_exam_code', {
      p_code_id: codeId,
      p_reason: 'NX misconduct',
    })
    expect(v.error).toBeNull()

    const before = await row(voidedId)
    expect(before.voided_at).not.toBeNull()
    expect(before.score_percentage).toBeNull()
    expect(before.passed).toBeNull()

    const fin = await student.rpc('finish_quiz_session', {
      p_session_id: voidedId,
      p_device_id: crypto.randomUUID(),
    })
    expect(fin.error).toBeNull()
    expect(await row(voidedId)).toEqual(before)

    await student.rpc('complete_overdue_exam_session', { p_session_id: voidedId })
    expect(await row(voidedId)).toEqual(before)

    const unvoid = await student
      .from('quiz_sessions')
      .update({ voided_at: null })
      .eq('id', voidedId)
    expect(unvoid.error?.code).toBe('42501')
    const reopen = await student.from('quiz_sessions').update({ ended_at: null }).eq('id', voidedId)
    expect(reopen.error?.code).toBe('42501')
    expect(await row(voidedId)).toEqual(before)

    const keys = await student.rpc('get_report_correct_options', { p_session_id: voidedId })
    expect(keys.error).toBeNull()
    expect(keys.data).toEqual([])

    // Control arm: same student, same finish path, no void → graded.
    const liveId = await liveSession()
    const ctl = await student.rpc('finish_quiz_session', {
      p_session_id: liveId,
      p_device_id: crypto.randomUUID(),
    })
    expect(ctl.error).toBeNull()
    const graded = await row(liveId)
    expect(graded.ended_at).not.toBeNull()
    expect(graded.voided_at).toBeNull()
    expect(graded.score_percentage).not.toBeNull()
    expect(graded.passed).not.toBeNull()
  })
})
