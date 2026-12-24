/**
 * Red Team Spec: the owner looks for right or wrong of a voided attempt (R-ASSESS-04, R-ASSESS-08).
 *
 * Every attempt is saved and finished by the student through the database functions (one right and
 * one wrong answer), then voided by the admin with end_finished_attempt_misconduct.
 *
 * ST (rls-bypass): is_correct by table select, exact count on a filter, embed through quiz_sessions,
 *     the counted_student_responses view and GraphQL. CONTROL: each read works before the void, and a
 *     second attempt that is not voided stays readable.
 * SU (answer-oracle): derived values: fsrs_cards, the "incorrect" filter, get_daily_activity,
 *     get_subject_scores, history, the own session row and the complete_overdue_exam_session replay.
 *     CONTROL: each value shows the result before the void.
 * SV (sibling-guard-gap): the result event in audit_events by select, metadata filter count and
 *     GraphQL. CONTROL: readable before the void; the event of the second attempt stays readable.
 * SW (idor): get_own_voided_answers by another student, by a visitor and during a live internal exam.
 *     CONTROL: the owner gets both answers of both tables, with no result column.
 */

import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedRedTeamUsers, VICTIM_EMAIL, VICTIM_PASSWORD } from './helpers/seed-users'
import {
  cleanupVoidedAttemptFixture,
  setupVoidedAttemptFixture,
  type VoidedAttemptFixture,
  voidForMisconduct,
} from './helpers/voided-finished-attempt'
import { type GradedAttempt, gradedAttempt, pickMcQuestions } from './helpers/voided-graded-attempt'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string
const TABLES = ['quiz_session_answers', 'student_responses'] as const

test.describe('Red Team: own result of a voided attempt (ST, SU, SV, SW)', () => {
  test.setTimeout(180_000)
  let f: VoidedAttemptFixture

  test.beforeAll(async () => {
    f = await setupVoidedAttemptFixture('redteam-voided-reads')
  })

  test.afterEach(async () => {
    await cleanupVoidedAttemptFixture(f)
  })

  /** The attempt to void and a second attempt that stays valid, over four different questions. */
  async function twoAttempts(): Promise<{ target: GradedAttempt; kept: GradedAttempt }> {
    const [q1, q2, q3, q4] = await pickMcQuestions(f)
    if (!q1 || !q2 || !q3 || !q4) throw new Error('four questions expected')
    return { target: await gradedAttempt(f, q1, q2), kept: await gradedAttempt(f, q3, q4) }
  }

  async function gql(collection: string, filter: string, fields: string) {
    const { data } = await f.stu.auth.getSession()
    const res = await fetch(`${SUPABASE_URL}/graphql/v1`, {
      method: 'POST',
      headers: {
        apikey: ANON_KEY,
        Authorization: `Bearer ${data.session?.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: `{ ${collection}(filter: ${filter}) { edges { node { ${fields} } } } }`,
      }),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      data?: Record<string, { edges: { node: Record<string, unknown> }[] }> | null
      errors?: unknown
    }
    expect(body.errors).toBeUndefined()
    return (body.data?.[collection]?.edges ?? []).map((e) => e.node)
  }

  test('ST: no transport gives the owner is_correct of a voided attempt', async () => {
    const { target, kept } = await twoAttempts()

    /** Rows with is_correct that each transport gives for one attempt. */
    const read = async (sessionId: string) => {
      const out: Record<string, number> = {}
      for (const table of TABLES) {
        const rows = await f.stu
          .from(table)
          .select('question_id, is_correct')
          .eq('session_id', sessionId)
        expect(rows.error, table).toBeNull()
        out[`${table} select`] = (rows.data ?? []).length
        const right = await f.stu
          .from(table)
          .select('id', { count: 'exact', head: true })
          .eq('session_id', sessionId)
          .eq('is_correct', true)
        expect(right.error, `${table} count`).toBeNull()
        out[`${table} count of right`] = right.count ?? -1
        const embed = await f.stu
          .from('quiz_sessions')
          .select(`id, ${table}(question_id, is_correct)`)
          .eq('id', sessionId)
          .single()
        expect(embed.error, `${table} embed`).toBeNull()
        out[`${table} embed`] = (
          (embed.data as unknown as Record<string, unknown[]>)[table] ?? []
        ).length
        out[`${table} graphql`] = (
          await gql(`${table}Collection`, `{ session_id: { eq: "${sessionId}" } }`, 'is_correct')
        ).length
      }
      const view = await f.stu
        .from('counted_student_responses')
        .select('question_id, is_correct')
        .eq('session_id', sessionId)
      expect(view.error, 'view').toBeNull()
      out.view = (view.data ?? []).length
      return out
    }
    const open = {
      'quiz_session_answers select': 2,
      'quiz_session_answers count of right': 1,
      'quiz_session_answers embed': 2,
      'quiz_session_answers graphql': 2,
      'student_responses select': 2,
      'student_responses count of right': 1,
      'student_responses embed': 2,
      'student_responses graphql': 2,
      view: 2,
    }

    // CONTROL: before the void each transport gives the rows.
    expect(await read(target.sessionId)).toEqual(open)

    await voidForMisconduct(f, target.sessionId)

    expect(await read(target.sessionId)).toEqual({
      'quiz_session_answers select': 0,
      'quiz_session_answers count of right': 0,
      'quiz_session_answers embed': 0,
      'quiz_session_answers graphql': 0,
      'student_responses select': 0,
      'student_responses count of right': 0,
      'student_responses embed': 0,
      'student_responses graphql': 0,
      view: 0,
    })
    // CONTROL: the attempt that is not voided stays readable.
    expect(await read(kept.sessionId)).toEqual(open)
  })

  test('SU: no derived value tells the owner the result of a voided attempt', async () => {
    const [q1, q2] = await pickMcQuestions(f)
    if (!q1 || !q2) throw new Error('two questions expected')

    const today = async () => {
      const r = await f.stu.rpc('get_daily_activity', { p_student_id: f.stuId, p_days: 1 })
      expect(r.error).toBeNull()
      const [row] = r.data as { total: number; correct: number; incorrect: number }[]
      return { total: row?.total, correct: row?.correct, incorrect: row?.incorrect }
    }
    const incorrectPool = async () => {
      const r = await f.stu.rpc('get_random_question_ids', {
        p_subject_id: q1.subjectId,
        p_topic_ids: null,
        p_subtopic_ids: null,
        p_count: 500,
        p_filters: ['incorrect'],
      })
      expect(r.error).toBeNull()
      return JSON.stringify(r.data)
    }
    const cards = async () => {
      const r = await f.stu
        .from('fsrs_cards')
        .select('question_id, last_was_correct, consecutive_correct_count')
        .in('question_id', [q1.id, q2.id])
      expect(r.error).toBeNull()
      return Object.fromEntries(
        (r.data ?? []).map((c) => [
          c.question_id,
          [c.last_was_correct, c.consecutive_correct_count],
        ]),
      )
    }

    const base = await today()
    const a = await gradedAttempt(f, q1, q2)
    const own = async () => {
      const row = await f.stu
        .from('quiz_sessions')
        .select('score_percentage, passed, correct_count')
        .eq('id', a.sessionId)
        .single()
      expect(row.error).toBeNull()
      const hist = await f.stu.rpc('list_my_internal_exam_history')
      expect(hist.error).toBeNull()
      const h = (hist.data as { id: string; score_percentage: number; passed: boolean }[]).find(
        (r) => r.id === a.sessionId,
      )
      const scores = await f.stu.rpc('get_subject_scores', { p_student_id: f.stuId, p_limit: 100 })
      expect(scores.error).toBeNull()
      const overdue = await f.stu.rpc('complete_overdue_exam_session', {
        p_session_id: a.sessionId,
      })
      expect(overdue.error).toBeNull()
      return {
        row: row.data,
        history: { score: h?.score_percentage, passed: h?.passed },
        subjectScores: (scores.data as { subject_id: string; avg_score: number }[])
          .filter((s) => s.subject_id === a.subjectId)
          .map((s) => s.avg_score),
        overdueScore: overdue.data.score_percentage,
      }
    }

    // CONTROL: before the void each value shows the result.
    expect(await own()).toEqual({
      row: { score_percentage: 50, passed: false, correct_count: 1 },
      history: { score: 50, passed: false },
      subjectScores: [50],
      overdueScore: 50,
    })
    expect(await cards()).toEqual({ [q1.id]: [true, 0], [q2.id]: [false, 0] })
    expect(await incorrectPool()).toContain(q2.id)
    expect(await today()).toEqual({
      total: Number(base.total) + 2,
      correct: Number(base.correct) + 1,
      incorrect: Number(base.incorrect) + 1,
    })

    await voidForMisconduct(f, a.sessionId)

    expect(await own()).toEqual({
      row: { score_percentage: null, passed: null, correct_count: 0 },
      history: { score: null, passed: null },
      subjectScores: [],
      overdueScore: null,
    })
    expect(await cards()).toEqual({ [q1.id]: [null, 0], [q2.id]: [null, 0] })
    expect(await incorrectPool()).not.toContain(q2.id)
    expect(await today()).toEqual(base)
  })

  test('SV: the owner reads no result event of a voided attempt', async () => {
    const { target, kept } = await twoAttempts()
    const read = async (sessionId: string) => {
      const rows = await f.stu
        .from('audit_events')
        .select('event_type, metadata')
        .eq('resource_id', sessionId)
      expect(rows.error).toBeNull()
      const count = await f.stu
        .from('audit_events')
        .select('id', { count: 'exact', head: true })
        .eq('resource_id', sessionId)
        .eq('metadata->>score', '50.00')
      expect(count.error).toBeNull()
      const graph = await gql(
        'audit_eventsCollection',
        `{ resource_id: { eq: "${sessionId}" } }`,
        'event_type metadata',
      )
      return {
        rows: (rows.data ?? []).map((r) => [r.event_type, r.metadata.score, r.metadata.passed]),
        count: count.count,
        graphql: graph.map((n) => n.event_type),
      }
    }
    const open = {
      rows: [['internal_exam.completed', 50, false]],
      count: 1,
      graphql: ['internal_exam.completed'],
    }

    // CONTROL: before the void the owner reads the event with the score.
    expect(await read(target.sessionId)).toEqual(open)

    await voidForMisconduct(f, target.sessionId)

    expect(await read(target.sessionId)).toEqual({ rows: [], count: 0, graphql: [] })
    expect(await read(kept.sessionId)).toEqual(open)
    // The event is closed, not removed.
    const stored = await f.admin
      .from('audit_events')
      .select('id')
      .eq('resource_id', target.sessionId)
      .eq('event_type', 'internal_exam.completed')
    expect(stored.error).toBeNull()
    expect(stored.data).toHaveLength(1)
  })

  test('SW: only the owner reads the answers of a voided attempt, and no result comes with them', async () => {
    const { target, kept } = await twoAttempts()
    await voidForMisconduct(f, target.sessionId)

    type Row = Record<string, unknown>
    const own = await f.stu.rpc('get_own_voided_answers')
    expect(own.error).toBeNull()
    const rows = (own.data as Row[]).filter((r) => r.session_id === target.sessionId)
    expect(rows.map((r) => `${r.source}:${r.question_id}:${r.selected_option_id}`).sort()).toEqual(
      TABLES.flatMap((t) => [
        `${t}:${target.right.id}:${target.right.selected}`,
        `${t}:${target.wrong.id}:${target.wrong.selected}`,
      ]).sort(),
    )
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual([
        'answered_at',
        'blank_index',
        'question_id',
        'response_text',
        'response_time_ms',
        'row_id',
        'selected_option_id',
        'session_id',
        'source',
      ])
      expect(r.response_time_ms).toBe(1500)
      expect(r.blank_index).toBeNull()
      expect(r.response_text).toBeNull()
    }
    expect((own.data as Row[]).filter((r) => r.session_id === kept.sessionId)).toEqual([])

    await seedRedTeamUsers()
    const other = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)
    const foreign = await other.rpc('get_own_voided_answers').eq('session_id', target.sessionId)
    expect(foreign.error).toBeNull()
    expect(foreign.data).toEqual([])

    const visitor = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } })
    const anon = await visitor.rpc('get_own_voided_answers')
    expect(anon.data).toBeNull()
    expect(anon.error?.code).toBe('42501')

    const live = await f.admin
      .from('quiz_sessions')
      .insert({
        organization_id: f.orgId,
        student_id: f.stuId,
        mode: 'internal_exam',
        subject_id: target.subjectId,
        config: { pass_mark: 75, question_ids: [target.right.id] },
        total_questions: 1,
        time_limit_seconds: 600,
      })
      .select('id')
      .single()
    if (live.error || !live.data) throw new Error(`live exam: ${live.error?.message}`)
    f.sessionIds.push(live.data.id as string)
    const during = await f.stu.rpc('get_own_voided_answers')
    expect(during.data).toBeNull()
    expect(during.error?.message).toBe('live_exam_in_progress')
  })
})
