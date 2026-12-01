import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcResult, requireRpcRows } from './guards'
import {
  insertSession,
  type ProgressFixture,
  setupProgressFixture,
  startPractice,
} from './quiz-progress-fixture'
import { seedQuestions, seedReferenceData } from './seed'
import { getAuthenticatedClient } from './setup'

// #1778 3.16f-3: a voided attempt leaves the admin roster, weak topics and KPI sessions count.

const PASSWORD = 'test-pass-123'

type StudentRow = {
  id: string
  session_count: number | string
  avg_score: number | string | null
  mastery: number | string
}
type WeakRow = { topic_id: string; avg_score: number | string; student_count: number | string }

const isoDay = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
const noonOf = (offset: number) => `${isoDay(offset)}T12:00:00Z`
const num = (v: number | string | null | undefined) => Number(v ?? 0)

describe('voided attempts are excluded from admin roster, weak topics and KPI sessions', () => {
  let f: ProgressFixture
  let refs2: Awaited<ReturnType<typeof seedReferenceData>>
  let orgAdmin: SupabaseClient
  let orgAdminId = ''
  let sessionV = ''
  let activeQuestionCount = 0

  const snap = {} as Record<
    'before' | 'after',
    { student: StudentRow | undefined; weak: WeakRow | undefined; sessions: number }
  >

  async function insertResponse(row: {
    q: string
    sessionId: string | null
    correct: boolean
    at: string
  }) {
    const { error } = await f.admin.from('student_responses').insert({
      organization_id: f.orgId,
      student_id: f.studentId,
      question_id: row.q,
      session_id: row.sessionId,
      selected_option_id: row.correct ? 'b' : 'a',
      is_correct: row.correct,
      response_time_ms: 1000,
      created_at: row.at,
    })
    if (error) throw new Error(`insertResponse: ${error.message}`)
  }

  async function endSession(id: string, voided: boolean, score: number | null = null) {
    const now = new Date().toISOString()
    const patch = voided
      ? { ended_at: now, voided_at: now, score_percentage: null, passed: null, correct_count: 0 }
      : { ended_at: now, score_percentage: score }
    const { data, error } = await f.admin
      .from('quiz_sessions')
      .update(patch)
      .eq('id', id)
      .select('id')
    if (error) throw new Error(`endSession: ${error.message}`)
    if (data?.length !== 1) throw new Error(`endSession: expected 1 row, got ${data?.length ?? 0}`)
  }

  async function snapshot() {
    const { data: sd, error: sErr } = await orgAdmin.rpc('get_admin_dashboard_students', {
      p_status: null,
      p_sort: 'name',
      p_dir: 'asc',
      p_limit: 1000,
      p_offset: 0,
    })
    if (sErr) throw new Error(`students: ${sErr.message}`)
    const students = requireRpcRows<StudentRow>(sd, 'get_admin_dashboard_students')
    const { data: wd, error: wErr } = await orgAdmin.rpc('get_admin_weak_topics', {
      p_limit: 1000,
    })
    if (wErr) throw new Error(`weak: ${wErr.message}`)
    const weak = requireRpcRows<WeakRow>(wd, 'get_admin_weak_topics')
    const { data: kd, error: kErr } = await orgAdmin.rpc('get_admin_dashboard_kpis', {
      p_range_days: 30,
    })
    if (kErr) throw new Error(`kpis: ${kErr.message}`)
    const kpis = requireRpcResult<Record<string, unknown>>(kd, 'get_admin_dashboard_kpis')
    const sessionsThisPeriod = kpis.sessionsThisPeriod
    if (typeof sessionsThisPeriod !== 'number') {
      throw new Error('kpis: sessionsThisPeriod is not a number')
    }
    return {
      student: students.find((r) => r.id === f.studentId),
      weak: weak.find((r) => r.topic_id === refs2.topicId),
      sessions: sessionsThisPeriod,
    }
  }

  beforeAll(async () => {
    f = await setupProgressFixture('voidadmin')
    const suffix = fixtureSuffix()
    refs2 = await seedReferenceData({
      admin: f.admin,
      subjectCode: `X${suffix}`,
      subjectName: `Void Admin Subject ${suffix}`,
      topicCode: `X${suffix}-01`,
      topicName: `Void Admin Topic ${suffix}`,
    })
    const s2q = await seedQuestions({
      admin: f.admin,
      orgId: f.orgId,
      createdBy: f.studentId,
      subjectId: refs2.subjectId,
      topicId: refs2.topicId,
      count: 2,
    })
    const { count, error: cErr } = await f.admin
      .from('questions')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', f.orgId)
      .eq('status', 'active')
      .is('deleted_at', null)
    if (cErr) throw new Error(`active question count: ${cErr.message}`)
    if (count === null) throw new Error('active question count: null')
    activeQuestionCount = count
    const q1 = f.mcIds[0] as string
    const q2 = f.mcIds[1] as string
    const q3 = s2q.questionIds[0] as string
    const q4 = s2q.questionIds[1] as string

    const adminEmail = `orgadmin-voidadmin-${suffix}@test.local`
    const { data: au, error: auErr } = await f.admin.auth.admin.createUser({
      email: adminEmail,
      password: PASSWORD,
      email_confirm: true,
    })
    if (auErr || !au.user) throw new Error(`org admin auth: ${auErr?.message}`)
    orgAdminId = au.user.id
    const { error: uErr } = await f.admin.from('users').insert({
      id: orgAdminId,
      organization_id: f.orgId,
      email: adminEmail,
      full_name: 'orgadmin',
      role: 'admin',
    })
    if (uErr) throw new Error(`org admin row: ${uErr.message}`)
    orgAdmin = await getAuthenticatedClient({ email: adminEmail, password: PASSWORD })

    // Controls that stay counted.
    await insertResponse({ q: q1, sessionId: null, correct: true, at: noonOf(-3) })
    const practice = await startPractice(f, 'quick_quiz', [q2])
    await insertResponse({
      q: q2,
      sessionId: practice,
      correct: false,
      at: new Date().toISOString(),
    })
    await endSession(practice, false, 60)

    // Session V: S2 answers come from V only; Q2 correct is the latest answer to Q2.
    sessionV = await insertSession({ f, mode: 'internal_exam', questionIds: [q2, q3, q4] })
    await insertResponse({ q: q3, sessionId: sessionV, correct: true, at: noonOf(-1) })
    await insertResponse({
      q: q4,
      sessionId: sessionV,
      correct: true,
      at: new Date().toISOString(),
    })
    await insertResponse({
      q: q2,
      sessionId: sessionV,
      correct: true,
      at: new Date(Date.now() + 1000).toISOString(),
    })
    await endSession(sessionV, false, 80)

    snap.before = await snapshot()
    await endSession(sessionV, true)
    snap.after = await snapshot()
  })

  afterAll(async () => {
    const errors: string[] = []
    const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
    if (f && orgAdminId) {
      try {
        const { error } = await f.admin.from('users').delete().eq('id', orgAdminId)
        if (error) errors.push(`org admin row: ${error.message}`)
      } catch (e) {
        errors.push(msg(e))
      }
      try {
        const { error } = await f.admin.auth.admin.deleteUser(orgAdminId)
        if (error) errors.push(`org admin auth: ${error.message}`)
      } catch (e) {
        errors.push(msg(e))
      }
    }
    let tornDown = true
    try {
      await f?.teardown()
    } catch (e) {
      tornDown = false
      errors.push(msg(e))
    }
    if (refs2 && tornDown) {
      try {
        await cleanupReferenceData({ admin: f.admin, refs: [refs2] })
      } catch (e) {
        errors.push(msg(e))
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  describe('AC1: get_admin_dashboard_students', () => {
    it('mastery drops after the void', () => {
      expect(snap.before.student).toBeDefined()
      expect(snap.after.student).toBeDefined()
      const T = activeQuestionCount
      // T=11: 36 -> 9
      expect(num(snap.before.student?.mastery)).toBe(Math.round((4 / T) * 100))
      expect(num(snap.after.student?.mastery)).toBe(Math.round((1 / T) * 100))
      expect(num(snap.before.student?.mastery)).toBeGreaterThan(num(snap.after.student?.mastery))
    })

    it('session_count is N before the void and N-1 after', () => {
      const before = num(snap.before.student?.session_count)
      expect(before).toBe(2)
      expect(num(snap.after.student?.session_count)).toBe(before - 1)
    })

    it('avg_score excludes the voided session', () => {
      expect(snap.before.student?.avg_score).not.toBeNull()
      expect(snap.after.student?.avg_score).not.toBeNull()
      expect(num(snap.before.student?.avg_score)).toBe(70)
      expect(num(snap.after.student?.avg_score)).toBe(60)
    })
  })

  describe('AC2: get_admin_weak_topics', () => {
    it('the S2 topic row from V only disappears after the void', () => {
      expect(snap.before.weak).toBeDefined()
      expect(num(snap.before.weak?.avg_score)).toBe(100)
      expect(num(snap.before.weak?.student_count)).toBe(1)
      expect(snap.after.weak).toBeUndefined()
    })
  })

  describe('AC3: get_admin_dashboard_kpis', () => {
    it('sessionsThisPeriod is N before the void and N-1 after', () => {
      expect(snap.before.sessions).toBeGreaterThanOrEqual(2)
      expect(snap.after.sessions).toBe(snap.before.sessions - 1)
    })
  })
})
