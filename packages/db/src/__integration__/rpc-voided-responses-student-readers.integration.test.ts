import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { cleanupReferenceData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcRows } from './guards'
import { psql } from './psql'
import {
  insertSession,
  type ProgressFixture,
  setupProgressFixture,
  startPractice,
} from './quiz-progress-fixture'
import { seedQuestions, seedReferenceData } from './seed'

// #1778 3.16f-1: a voided attempt counts toward no student progress. Readers 1-5 read
// public.counted_student_responses. The fixture lives here (not a shared file).

const VIEW = 'counted_student_responses'

type Snapshot = {
  mastery: Array<{ subject_id: string; topic_id: string | null; correct: number | string }>
  streak: Array<{ current_streak: number; best_streak: number }>
  lastPracticed: Array<{ subject_id: string; last_practiced_at: string }>
  dailySubjects: string[]
  activity: Array<{
    day: string
    total: number | string
    correct: number | string
    incorrect: number | string
  }>
}

// One UTC-day anchor for the whole file. The readers bucket by date (created_at::date,
// CURRENT_DATE, UTC date), never by an upper bound of now(), so fixed offsets inside the anchor day
// stay deterministic whenever the suite starts.
const ANCHOR_MS = Math.floor(Date.now() / 86_400_000) * 86_400_000
const isoDay = (offset: number) =>
  new Date(ANCHOR_MS + offset * 86_400_000).toISOString().slice(0, 10)
const todayAt = (hours: number) => new Date(ANCHOR_MS + hours * 3_600_000).toISOString()
const noonOf = (offset: number) => `${isoDay(offset)}T12:00:00Z`

describe('voided attempts are excluded from student progress readers', () => {
  let f: ProgressFixture
  let refs2: Awaited<ReturnType<typeof seedReferenceData>>
  let s1 = ''
  let s2 = ''
  let sessionV = ''
  let practiceQ2At = ''
  let voidedQ2At = ''
  let q1 = ''
  let q2 = ''
  let q3 = ''
  let q4 = ''
  let rowsBefore: unknown[] = []
  let rowsAfter: unknown[] = []
  let tableRowsAfter: unknown[] = []
  let before: Snapshot
  let after: Snapshot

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

  async function insertAnswer(q: string) {
    const { error } = await f.admin.from('quiz_session_answers').insert({
      session_id: sessionV,
      question_id: q,
      selected_option_id: 'b',
      is_correct: true,
      response_time_ms: 1000,
    })
    if (error) throw new Error(`insertAnswer: ${error.message}`)
  }

  async function endSession(id: string, voided: boolean) {
    const patch = voided
      ? {
          ended_at: new Date().toISOString(),
          voided_at: new Date().toISOString(),
          score_percentage: null,
          passed: null,
          correct_count: 0,
        }
      : { ended_at: new Date().toISOString() }
    const { error } = await f.admin.from('quiz_sessions').update(patch).eq('id', id)
    if (error) throw new Error(`endSession: ${error.message}`)
  }

  async function viewRows(): Promise<unknown[]> {
    const { data, error } = await f.admin
      .from(VIEW)
      .select('*')
      .eq('student_id', f.studentId)
      .order('id')
    if (error) throw new Error(`view read: ${error.message}`)
    return requireRpcRows<unknown>(data, VIEW)
  }

  async function tableRows(): Promise<unknown[]> {
    const { data, error } = await f.admin
      .from('student_responses')
      .select('*')
      .eq('student_id', f.studentId)
      .order('id')
    if (error) throw new Error(`table read: ${error.message}`)
    return requireRpcRows<unknown>(data, 'student_responses')
  }

  async function snapshot(): Promise<Snapshot> {
    const rpc = async <T>(name: string, args?: Record<string, unknown>) => {
      const { data, error } = await f.student.rpc(name, args)
      if (error) throw new Error(`${name}: ${error.message}`)
      return requireRpcRows<T>(data, name)
    }
    const daily = await rpc<{ day: string; subject_id: string }>('get_daily_subjects', {
      p_days: 7,
    })
    return {
      mastery: await rpc('get_student_mastery_stats'),
      streak: await rpc('get_student_streak'),
      lastPracticed: await rpc('get_student_last_practiced'),
      dailySubjects: daily.map((r) => `${r.day}|${r.subject_id}`),
      activity: await rpc('get_daily_activity', { p_student_id: f.studentId, p_days: 7 }),
    }
  }

  beforeAll(async () => {
    f = await setupProgressFixture('voidresp')
    const suffix = fixtureSuffix()
    refs2 = await seedReferenceData({
      admin: f.admin,
      subjectCode: `V${suffix}`,
      subjectName: `Void Subject ${suffix}`,
      topicCode: `V${suffix}-01`,
      topicName: `Void Topic ${suffix}`,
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

    // Controls that stay counted: session-less rows (Q1 and Q2 correct, D-3) and a practice session.
    await insertResponse({ q: q1, sessionId: null, correct: true, at: noonOf(-3) })
    await insertResponse({ q: q2, sessionId: null, correct: true, at: noonOf(-3) })
    const practice = await startPractice(f, 'quick_quiz', [q2])
    practiceQ2At = todayAt(1)
    await insertResponse({
      q: q2,
      sessionId: practice,
      correct: false,
      at: practiceQ2At,
    })
    await endSession(practice, false)

    // Voided-to-be session V: ended, voided_at still NULL.
    sessionV = await insertSession({ f, mode: 'internal_exam', questionIds: [q2, q3, q4] })
    await insertResponse({ q: q3, sessionId: sessionV, correct: true, at: noonOf(-1) })
    await insertResponse({
      q: q4,
      sessionId: sessionV,
      correct: true,
      at: todayAt(2),
    })
    voidedQ2At = todayAt(3)
    await insertResponse({
      q: q2,
      sessionId: sessionV,
      correct: true,
      at: voidedQ2At,
    })
    for (const q of [q3, q4, q2]) await insertAnswer(q)
    const { error: endErr } = await f.admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', sessionV)
    if (endErr) throw new Error(`end V: ${endErr.message}`)

    rowsBefore = await viewRows().catch(() => [])
    before = await snapshot()
    await endSession(sessionV, true)
    rowsAfter = await viewRows().catch(() => [])
    tableRowsAfter = await tableRows()
    after = await snapshot()
  })

  afterAll(async () => {
    await f?.teardown()
    if (refs2) await cleanupReferenceData({ admin: f.admin, refs: [refs2] })
  })

  describe('AC1: view access', () => {
    const priv = (role: string, p: string) =>
      psql(`SELECT has_table_privilege('${role}', 'public.${VIEW}', '${p}');`).out

    it('is a security_invoker view', () => {
      const { out } = psql(
        `SELECT array_to_string(reloptions, ',') FROM pg_class WHERE oid = 'public.${VIEW}'::regclass;`,
      )
      expect(out).toContain('security_invoker=true')
    })

    it('grants authenticated SELECT only and anon nothing', () => {
      expect(priv('authenticated', 'SELECT')).toBe('t')
      for (const p of ['INSERT', 'UPDATE', 'DELETE']) expect(priv('authenticated', p)).toBe('f')
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) expect(priv('anon', p)).toBe('f')
    })

    it('rejects a student INSERT with 42501', async () => {
      const { error } = await f.student.from(VIEW).insert({
        organization_id: f.orgId,
        student_id: f.studentId,
        question_id: q1,
        selected_option_id: 'b',
        is_correct: true,
        response_time_ms: 1,
      })
      expect(error?.code).toBe('42501')
    })

    it('shows student A their own rows and student B none of them', async () => {
      const own = await f.student.from(VIEW).select('id').eq('student_id', f.studentId)
      expect(own.error).toBeNull()
      expect(own.data?.length ?? 0).toBeGreaterThan(0)
      const other = await f.other.from(VIEW).select('id').eq('student_id', f.studentId)
      expect(other.error).toBeNull()
      expect(other.data).toEqual([])
    })
  })

  describe('AC2: view content', () => {
    it('equals the table rows before the void', () => {
      expect(rowsBefore.length).toBeGreaterThan(0)
      expect(rowsBefore.length).toBe(6)
    })

    it('drops only the voided session rows after the void', () => {
      const ids = (rows: unknown[]) => rows.map((r) => (r as { id: string }).id)
      const kept = tableRowsAfter.filter(
        (r) => (r as { session_id: string | null }).session_id !== sessionV,
      )
      expect(tableRowsAfter.length).toBe(6)
      expect(kept.length).toBe(3)
      expect(ids(rowsAfter)).toEqual(ids(kept))
      expect(rowsAfter.some((r) => (r as { session_id: string | null }).session_id === null)).toBe(
        true,
      )
    })
  })

  const num = (v: number | string | undefined) => Number(v ?? 0)
  const correctOf = (s: Snapshot, subject: string) =>
    num(s.mastery.find((r) => r.subject_id === subject && r.topic_id === null)?.correct)

  it('AC3: mastery for the voided subject drops from 2 to 0 and the other subject is unchanged', () => {
    expect(correctOf(before, s2)).toBe(2)
    expect(correctOf(after, s2)).toBe(0)
    expect(correctOf(before, s1)).toBe(2)
    expect(correctOf(after, s1)).toBe(2)
  })

  it('AC4: streak falls from 2 to 1 once the voided day no longer counts', () => {
    expect(before.streak[0]).toEqual({ current_streak: 2, best_streak: 2 })
    expect(after.streak[0]).toEqual({ current_streak: 1, best_streak: 1 })
  })

  it('AC5: last practiced for the voided subject disappears and the other subject is unchanged', () => {
    const at = (s: Snapshot, subject: string) =>
      s.lastPracticed.find((r) => r.subject_id === subject)?.last_practiced_at
    expect(at(before, s2)).toBeDefined()
    expect(at(after, s2)).toBeUndefined()
    const ms = (v: string | undefined) => new Date(v as string).getTime()
    expect(ms(at(before, s1))).toBe(new Date(voidedQ2At).getTime())
    expect(ms(at(after, s1))).toBe(new Date(practiceQ2At).getTime())
  })

  it('AC6: daily subjects lose the voided pairs and keep the control pair', () => {
    const pairs = [`${isoDay(-1)}|${s2}`, `${isoDay(0)}|${s2}`]
    for (const p of pairs) expect(before.dailySubjects).toContain(p)
    for (const p of pairs) expect(after.dailySubjects).not.toContain(p)
    expect(before.dailySubjects).toContain(`${isoDay(-3)}|${s1}`)
    expect(after.dailySubjects).toContain(`${isoDay(-3)}|${s1}`)
  })

  describe('AC7: daily activity', () => {
    const row = (s: Snapshot, d: string) => s.activity.find((r) => r.day === d)
    const totals = (s: Snapshot, d: string) => [num(row(s, d)?.total), num(row(s, d)?.correct)]

    it('drops the voided rows from the D-1 and today counts', () => {
      expect(totals(before, isoDay(-1))).toEqual([1, 1])
      expect(totals(after, isoDay(-1))).toEqual([0, 0])
      expect(totals(before, isoDay(0))).toEqual([3, 2])
      expect(totals(after, isoDay(0))).toEqual([1, 0])
    })

    it('leaves the D-3 count unchanged', () => {
      expect(totals(before, isoDay(-3))).toEqual([2, 2])
      expect(totals(after, isoDay(-3))).toEqual([2, 2])
    })

    it('refuses student B reading student A activity', async () => {
      const { error } = await f.other.rpc('get_daily_activity', {
        p_student_id: f.studentId,
        p_days: 7,
      })
      expect(error?.message).toContain('forbidden')
    })
  })

  it('AC8: a partial index covers voided sessions', () => {
    const { out } = psql(
      `SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='idx_quiz_sessions_voided';`,
    )
    expect(out).toMatch(/\(id\) WHERE \(voided_at IS NOT NULL\)$/)
  })

  it('AC1: a deactivated student reads no rows through the view', async () => {
    const own = await f.student.from(VIEW).select('id').eq('student_id', f.studentId)
    expect(own.data?.length ?? 0).toBeGreaterThan(0)
    const active = await asPerson(f.studentId).rows(`SELECT id FROM ${VIEW}`)
    expect(active.data).toHaveLength(own.data?.length ?? 0)
    const { error } = await f.admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', f.studentId)
    expect(error).toBeNull()
    const gone = await asPerson(f.studentId).rows(`SELECT id FROM ${VIEW}`)
    expect(gone.error).toBeNull()
    expect(gone.data).toEqual([])
  })
})
