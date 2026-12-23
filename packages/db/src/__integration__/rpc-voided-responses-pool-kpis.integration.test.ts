import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcRows } from './guards'
import {
  insertSession,
  type ProgressFixture,
  setupProgressFixture,
  startPractice,
} from './quiz-progress-fixture'
import { seedQuestions, seedReferenceData } from './seed'
import { getAuthenticatedClient } from './setup'

// #1778 3.16f-2: a voided attempt counts toward no question-pool, discovery, admin KPI or
// TS reader (public.counted_student_responses).

const VIEW = 'counted_student_responses'
const PASSWORD = 'test-pass-123'

type DiscoveryRow = {
  subject_id: string
  n_all: number | string
  n_unseen: number | string
  n_incorrect: number | string
}
type Kpis = { avgMastery: number | string; examReadyStudents: number | string }
type ViewReads = { today: number; timesSeen: number; lastAnswered: string | null }

const ANCHOR_MS = Math.floor(Date.now() / 86_400_000) * 86_400_000
const isoDay = (offset: number) =>
  new Date(ANCHOR_MS + offset * 86_400_000).toISOString().slice(0, 10)
const todayAt = (hours: number) => new Date(ANCHOR_MS + hours * 3_600_000).toISOString()
const noonOf = (offset: number) => `${isoDay(offset)}T12:00:00Z`
const num = (v: number | string | undefined) => Number(v ?? 0)

describe('voided attempts are excluded from pool, discovery, KPI and TS readers', () => {
  let f: ProgressFixture
  let refs2: Awaited<ReturnType<typeof seedReferenceData>>
  let orgAdmin: SupabaseClient
  let orgAdminId = ''
  let s1 = ''
  let s2 = ''
  let sessionV = ''
  let sessionVB = ''
  let q1 = ''
  let q2 = ''
  let q3 = ''
  let q4 = ''
  let practiceQ2At = ''
  let voidedQ2At = ''

  const snap = {} as Record<
    'before' | 'after',
    {
      discovery: DiscoveryRow[]
      poolS2: number
      randomS2: string[]
      kpis: Kpis
      student: ViewReads
      service: ViewReads
    }
  >

  async function insertResponse(row: {
    student: string
    q: string
    sessionId: string | null
    correct: boolean
    at: string
  }) {
    const { error } = await f.admin.from('student_responses').insert({
      organization_id: f.orgId,
      student_id: row.student,
      question_id: row.q,
      session_id: row.sessionId,
      selected_option_id: row.correct ? 'b' : 'a',
      is_correct: row.correct,
      response_time_ms: 1000,
      created_at: row.at,
    })
    if (error) throw new Error(`insertResponse: ${error.message}`)
  }

  async function endSession(id: string, voided: boolean) {
    const now = new Date().toISOString()
    const patch = voided
      ? {
          ended_at: now,
          voided_at: now,
          score_percentage: null,
          passed: null,
          correct_count: 0,
        }
      : { ended_at: now }
    const { data, error } = await f.admin
      .from('quiz_sessions')
      .update(patch)
      .eq('id', id)
      .select('id')
    if (error) throw new Error(`endSession: ${error.message}`)
    if (data?.length !== 1 || data[0]?.id !== id) {
      throw new Error(`endSession: expected to update session ${id}, got ${data?.length ?? 0} rows`)
    }
  }

  async function rows<T>(client: SupabaseClient, name: string, args?: Record<string, unknown>) {
    const { data, error } = await client.rpc(name, args)
    if (error) throw new Error(`${name}: ${error.message}`)
    return requireRpcRows<T>(data, name)
  }

  /** Mirrors getQuestionsToday (dashboard-stats.ts) and getQuestionStats (question-stats.ts). */
  async function readView(client: SupabaseClient): Promise<ViewReads> {
    const { count, error: cErr } = await client
      .from(VIEW)
      .select('*', { count: 'exact', head: true })
      .eq('student_id', f.studentId)
      .gte('created_at', isoDay(0))
    if (cErr) throw new Error(`today: ${cErr.message}`)
    const { data: sr, error: sErr } = await client
      .from(VIEW)
      .select('is_correct, created_at')
      .eq('student_id', f.studentId)
      .eq('question_id', q2)
      .order('created_at', { ascending: false })
    if (sErr) throw new Error(`stats: ${sErr.message}`)
    const list = requireRpcRows<{ created_at: string }>(sr, VIEW)
    return {
      today: count ?? 0,
      timesSeen: list.length,
      lastAnswered: list[0]?.created_at ?? null,
    }
  }

  async function snapshot() {
    const poolArgs = {
      p_subject_id: s2,
      p_topic_ids: null,
      p_subtopic_ids: null,
      p_filters: ['unseen'],
    }
    const pool = await rows<{ n: number | string }>(f.student, 'get_filtered_question_counts', {
      ...poolArgs,
    })
    const random = await rows<string | { id: string }>(f.student, 'get_random_question_ids', {
      ...poolArgs,
      p_count: 10,
    })
    const { data: kpiData, error: kpiErr } = await orgAdmin.rpc('get_admin_dashboard_kpis', {
      p_range_days: 30,
    })
    if (kpiErr) throw new Error(`kpis: ${kpiErr.message}`)

    expect(kpiData).not.toBeNull()
    return {
      discovery: await rows<DiscoveryRow>(f.student, 'get_discovery_counts'),
      poolS2: pool.reduce((sum, r) => sum + num(r.n), 0),
      randomS2: random.map((r) => (typeof r === 'string' ? r : r.id)),
      kpis: kpiData as Kpis,
      student: await readView(f.student),
      service: await readView(f.admin),
    }
  }

  beforeAll(async () => {
    f = await setupProgressFixture('voidpool')
    const suffix = fixtureSuffix()
    refs2 = await seedReferenceData({
      admin: f.admin,
      subjectCode: `W${suffix}`,
      subjectName: `Void Pool Subject ${suffix}`,
      topicCode: `W${suffix}-01`,
      topicName: `Void Pool Topic ${suffix}`,
    })
    const s2q = await seedQuestions({
      admin: f.admin,
      orgId: f.orgId,
      createdBy: f.studentId,
      subjectId: refs2.subjectId,
      topicId: refs2.topicId,
      count: 2,
    })
    s2 = refs2.subjectId
    const { data: sub, error } = await f.admin
      .from('questions')
      .select('subject_id')
      .eq('id', f.mcIds[0] as string)
      .single()
    if (error || !sub) throw new Error(`s1 lookup: ${error?.message}`)
    s1 = sub.subject_id as string
    q1 = f.mcIds[0] as string
    q2 = f.mcIds[1] as string
    q3 = s2q.questionIds[0] as string
    q4 = s2q.questionIds[1] as string

    const adminEmail = `orgadmin-voidpool-${suffix}@test.local`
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

    // Controls that stay counted (student A): Q1 session-less D-3, practice session with Q2 wrong.
    await insertResponse({
      student: f.studentId,
      q: q1,
      sessionId: null,
      correct: true,
      at: noonOf(-3),
    })
    const practice = await startPractice(f, 'quick_quiz', [q2])
    practiceQ2At = todayAt(1)
    await insertResponse({
      student: f.studentId,
      q: q2,
      sessionId: practice,
      correct: false,
      at: practiceQ2At,
    })
    await endSession(practice, false)

    // Voided-to-be session V (student A): S2 mastery and "seen" come from V only.
    sessionV = await insertSession({ f, mode: 'internal_exam', questionIds: [q2, q3, q4] })
    await insertResponse({
      student: f.studentId,
      q: q3,
      sessionId: sessionV,
      correct: true,
      at: noonOf(-1),
    })
    await insertResponse({
      student: f.studentId,
      q: q4,
      sessionId: sessionV,
      correct: true,
      at: todayAt(2),
    })
    voidedQ2At = todayAt(3)
    await insertResponse({
      student: f.studentId,
      q: q2,
      sessionId: sessionV,
      correct: true,
      at: voidedQ2At,
    })
    for (const q of [q3, q4, q2]) {
      const { error: aErr } = await f.admin.from('quiz_session_answers').insert({
        session_id: sessionV,
        question_id: q,
        selected_option_id: 'b',
        is_correct: true,
        response_time_ms: 1000,
      })
      if (aErr) throw new Error(`insertAnswer: ${aErr.message}`)
    }
    await endSession(sessionV, false)

    // Keep the S1 pool to the five MC questions so B can reach 100% S1 mastery.
    const typedIds = [f.shortId, f.dialogId, f.orderingId, f.diagramId]
    const { data: sdRows, error: sdErr } = await f.admin
      .from('questions')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', typedIds)
      .select('id')
    if (sdErr) throw new Error(`soft-delete typed questions: ${sdErr.message}`)
    const sdIds = (sdRows ?? []).map((row) => row.id as string).sort()
    if (JSON.stringify(sdIds) !== JSON.stringify([...typedIds].sort())) {
      throw new Error(
        `soft-delete typed questions: expected ${typedIds.length} rows, got ${sdIds.length}`,
      )
    }

    // Student B: every S1 question correct in a counted session; S2 mastery from voided VB only.
    const { data: s1qs, error: qErr } = await f.admin
      .from('questions')
      .select('id')
      .eq('organization_id', f.orgId)
      .eq('subject_id', s1)
      .eq('status', 'active')
      .is('deleted_at', null)
    if (qErr) throw new Error(`s1 questions: ${qErr.message}`)
    const bSession = async (questionIds: string[]) => {
      const { data, error: e } = await f.admin
        .from('quiz_sessions')
        .insert({
          organization_id: f.orgId,
          student_id: f.otherStudentId,
          mode: 'internal_exam',
          config: { question_ids: questionIds, pass_mark: 75 },
          total_questions: questionIds.length,
          started_at: new Date().toISOString(),
        })
        .select('id')
        .single()
      if (e || !data) throw new Error(`B session insert: ${e?.message}`)
      return (data as { id: string }).id
    }
    const s1Ids = requireRpcRows<{ id: string }>(s1qs, 'questions').map((q) => q.id)
    const sessionB1 = await bSession(s1Ids)
    for (const q of s1Ids) {
      await insertResponse({
        student: f.otherStudentId,
        q,
        sessionId: sessionB1,
        correct: true,
        at: noonOf(-3),
      })
    }
    await endSession(sessionB1, false)
    sessionVB = await bSession([q3, q4])
    for (const q of [q3, q4]) {
      await insertResponse({
        student: f.otherStudentId,
        q,
        sessionId: sessionVB,
        correct: true,
        at: new Date().toISOString(),
      })
    }
    await endSession(sessionVB, false)

    // Incorrect FSRS card on a counted S1 question so n_incorrect is nonzero before the void.
    const { error: fsrsErr } = await f.admin
      .from('fsrs_cards')
      .insert({ student_id: f.studentId, question_id: q1, last_was_correct: false })
    if (fsrsErr) throw new Error(`fsrs card insert: ${fsrsErr.message}`)

    snap.before = await snapshot()
    await endSession(sessionV, true)
    await endSession(sessionVB, true)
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

  describe('AC1: get_discovery_counts', () => {
    const s2Row = (s: DiscoveryRow[]) => s.find((r) => r.subject_id === s2)

    it('moves Q3 and Q4 from seen to n_unseen after the void', () => {
      expect(num(s2Row(snap.before.discovery)?.n_unseen)).toBe(0)
      expect(num(s2Row(snap.after.discovery)?.n_unseen)).toBe(2)
    })

    it('leaves n_incorrect unchanged by the void', () => {
      expect(
        num(snap.before.discovery.find((r) => r.subject_id === s1)?.n_incorrect),
      ).toBeGreaterThan(0)
      const incorrect = (s: DiscoveryRow[]) =>
        s.map((r) => `${r.subject_id}:${num(r.n_incorrect)}`).sort()
      expect(incorrect(snap.after.discovery)).toEqual(incorrect(snap.before.discovery))
    })
  })

  describe('AC2: question pool unseen filter', () => {
    it('get_filtered_question_counts unseen for S2 gains Q3 and Q4 after the void', () => {
      expect(snap.before.poolS2).toBe(0)
      expect(snap.after.poolS2).toBe(2)
    })

    it('get_random_question_ids unseen can return Q3 after the void and not before', () => {
      expect(snap.before.randomS2).not.toContain(q3)
      expect(snap.after.randomS2).toContain(q3)
      expect(snap.after.randomS2).toContain(q4)
    })

    it('the unseen count matches the quiz ids', () => {
      expect(snap.after.randomS2.length).toBe(snap.after.poolS2)
    })
  })

  describe('AC3: get_admin_dashboard_kpis', () => {
    it('avgMastery falls once the voided S2 correct answers stop counting', () => {
      expect(num(snap.before.kpis.avgMastery)).toBeGreaterThan(num(snap.after.kpis.avgMastery))
    })

    it('examReadyStudents drops from 1 to 0 when the only S2 mastery came from the voided session', () => {
      expect(num(snap.before.kpis.examReadyStudents)).toBe(1)
      expect(num(snap.after.kpis.examReadyStudents)).toBe(0)
    })
  })

  // The service role skips the row rules, so its reads prove the filter of the view by itself.
  describe.each(['student', 'service'] as const)(
    'AC4: TS readers of the view (%s client)',
    (client) => {
      it('getQuestionsToday counts only the practice row of today after the void', () => {
        expect(snap.before[client].today).toBe(3)
        expect(snap.after[client].today).toBe(1)
      })

      it('getQuestionStats(Q2) goes from 2 seen / voided row to 1 seen / practice row', () => {
        const ms = (v: string | null) => new Date(v as string).getTime()
        expect(snap.before[client].timesSeen).toBe(2)
        expect(ms(snap.before[client].lastAnswered)).toBe(new Date(voidedQ2At).getTime())
        expect(snap.after[client].timesSeen).toBe(1)
        expect(ms(snap.after[client].lastAnswered)).toBe(new Date(practiceQ2At).getTime())
      })
    },
  )
})
