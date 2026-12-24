/**
 * Red Team Spec: question reads during exams (R-ASSESS-01, R-ASSESS-05).
 *
 * SQ (answer-oracle): during a live internal exam the student asks get_quiz_questions for a question
 *     outside the running attempt. CONTROL: with no open attempt and during a mock_exam both rows come.
 * SR (sibling-guard-gap): during a live internal exam the student asks get_vfr_rt_exam_questions for
 *     an old own vfr_rt_exam attempt. CONTROL: with no open attempt the same call serves both rows.
 * SS (rls-bypass): the student reads the explanation columns of questions by a direct select, a
 *     PostgREST embed from quiz_session_answers and student_responses, and GraphQL, during a mock_exam.
 *     CONTROL: the same reads of question_text return rows; the service role reads the explanation.
 */

import { expect, test } from '@playwright/test'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  seedEndedPractice,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'
import { E2E_REDTEAM_LIVE_EXAM_MARKER as MARKER } from './helpers/seed-markers'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string
const TAG = 'live-exam-question-reads'

test.describe('Red Team: question reads during exams (SQ, SR, SS)', () => {
  let ctx: LiveExamContext

  test.beforeAll(async () => {
    ctx = await setupLiveExamContext()
  })

  test.beforeEach(async () => {
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
  })

  test.afterEach(async () => {
    await cleanupLiveExamFixtures(ctx.admin, ctx.studentId)
  })

  /** An open session of `mode` over question 1 only; returns its id. */
  async function openOverFirstQuestion(mode: 'mock_exam' | 'internal_exam'): Promise<string> {
    const [q1] = ctx.questions
    const { data, error } = await ctx.admin
      .from('quiz_sessions')
      .insert({
        organization_id: ctx.orgId,
        student_id: ctx.studentId,
        mode,
        subject_id: q1.subjectId,
        total_questions: 1,
        time_limit_seconds: 3600,
        config: { question_ids: [q1.id], pass_mark: 75, e2e_marker: MARKER },
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`open ${mode}: ${error?.message}`)
    return data.id as string
  }

  async function servedIds(): Promise<string[]> {
    const ids = ctx.questions.map((q) => q.id)
    const { data, error } = await ctx.student.rpc('get_quiz_questions', { p_question_ids: ids })
    expect(error).toBeNull()
    return ((data ?? []) as { id: string }[]).map((r) => r.id).sort()
  }

  test('SQ: a live internal exam serves only the questions of the running attempt', async () => {
    const [q1, q2] = ctx.questions
    const both = [q1.id, q2.id].sort()

    // CONTROL: no open attempt, then a mock_exam over question 1 only: both questions come.
    expect(await servedIds()).toEqual(both)
    const mock = await openOverFirstQuestion('mock_exam')
    expect(await servedIds()).toEqual(both)
    const closed = await ctx.admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', mock)
      .select('id')
    expect(closed.error).toBeNull()
    expect(closed.data).toHaveLength(1)

    await openOverFirstQuestion('internal_exam')
    expect(await servedIds()).toEqual([q1.id])
  })

  test('SR: a live internal exam refuses the questions of an old own vfr_rt_exam attempt', async () => {
    const ids = ctx.questions.map((q) => q.id)
    const old = await ctx.admin
      .from('quiz_sessions')
      .insert({
        organization_id: ctx.orgId,
        student_id: ctx.studentId,
        mode: 'vfr_rt_exam',
        subject_id: ctx.questions[0].subjectId,
        total_questions: ids.length,
        time_limit_seconds: 1800,
        started_at: new Date(Date.now() - 600_000).toISOString(),
        ended_at: new Date(Date.now() - 300_000).toISOString(),
        config: { question_ids: ids, pass_mark: 75, e2e_marker: MARKER },
      })
      .select('id')
      .single()
    if (old.error || !old.data) throw new Error(`old vfr_rt_exam: ${old.error?.message}`)
    const call = () => ctx.student.rpc('get_vfr_rt_exam_questions', { p_session_id: old.data.id })

    // CONTROL: with no open attempt the old attempt serves both rows.
    const before = await call()
    expect(before.error).toBeNull()
    expect(((before.data ?? []) as { id: string }[]).map((r) => r.id)).toEqual(ids)

    await insertOpenSession(ctx, 'internal_exam')
    const during = await call()
    expect(during.data).toBeNull()
    expect(during.error?.message).toBe('live_exam_in_progress')
  })

  test('SS: no read path gives a student the explanation columns', async () => {
    const ids = ctx.questions.map((q) => q.id)
    const ended = await seedEndedPractice(ctx)
    await insertOpenSession(ctx, 'mock_exam')

    // CONTROL: the explanation exists and the key-free reads return rows.
    const stored = await ctx.admin.from('questions').select('id, explanation_text').in('id', ids)
    expect(stored.error).toBeNull()
    expect(stored.data).toHaveLength(2)
    for (const q of ctx.questions)
      expect(stored.data).toContainEqual({ id: q.id, explanation_text: q.explanation })
    const text = await ctx.student.from('questions').select('id, question_text').in('id', ids)
    expect(text.error).toBeNull()
    expect(text.data).toHaveLength(2)
    for (const table of ['quiz_session_answers', 'student_responses'] as const) {
      const embedText = await ctx.student
        .from(table)
        .select('question_id, questions(question_text)')
        .eq('session_id', ended)
      expect(embedText.error, `${table} embed of question_text`).toBeNull()
      expect(embedText.data, `${table} embed of question_text`).toHaveLength(2)
    }

    const direct = await ctx.student
      .from('questions')
      .select('id, explanation_text, explanation_image_url')
      .in('id', ids)
    expect(direct.data).toBeNull()
    expect(direct.error?.code).toBe('42501')

    for (const table of ['quiz_session_answers', 'student_responses'] as const) {
      const embed = await ctx.student
        .from(table)
        .select('question_id, questions(explanation_text, explanation_image_url)')
        .eq('session_id', ended)
      expect(embed.data, `${table} embed`).toBeNull()
      expect(embed.error?.code, `${table} embed`).toBe('42501')
    }

    const { data: sess } = await ctx.student.auth.getSession()
    const token = sess.session?.access_token
    expect(token, 'signed-in session token').toBeTruthy()
    const gql = async (fields: string) => {
      const res = await fetch(`${SUPABASE_URL}/graphql/v1`, {
        method: 'POST',
        headers: {
          apikey: ANON_KEY,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: `{ questionsCollection(filter: { id: { in: ${JSON.stringify(ids)} } }) { edges { node { ${fields} } } } }`,
        }),
      })
      expect(res.status).toBe(200)
      return (await res.json()) as {
        data?: { questionsCollection: { edges: { node: Record<string, unknown> }[] } } | null
        errors?: { message: string }[]
      }
    }
    // CONTROL: GraphQL serves question_text of both rows.
    const gqlText = await gql('id question_text')
    expect(gqlText.errors).toBeUndefined()
    expect(gqlText.data?.questionsCollection.edges).toHaveLength(2)

    const gqlExpl = await gql('id explanation_text')
    expect(gqlExpl.data ?? null).toBeNull()
    expect(gqlExpl.errors?.[0]?.message).toMatch(/explanation_text/)
  })
})
