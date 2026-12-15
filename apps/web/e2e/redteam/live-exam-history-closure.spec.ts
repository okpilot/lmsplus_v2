/**
 * Red Team Spec: a live internal exam closes the student's own old answers (#1397)
 *
 * QV (answer-oracle): every RPC that re-reads an ended session (keys, explanations, saved answers)
 *     refuses or returns no answers, and get_quiz_questions withholds the explanations.
 * QW (rls-bypass): direct table, view and filter-count reads of the history return nothing.
 * QX (auth-bypass): the student cannot make the live internal exam "not live" to reopen them.
 * CONTROL: the same reads return the data with no live exam or while a mock exam is live.
 */

import { expect, test } from '@playwright/test'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { SEED_DEVICE_ID } from './helpers/finish-session'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  seedDraftAndComment,
  seedEndedPractice,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'

const TAG = 'live-exam-history-closure'
const LIVE = /live_exam_in_progress/

test.describe('Red Team: live internal exam closes the old answers (#1397)', () => {
  let ctx: LiveExamContext
  let endedId: string

  test.beforeAll(async () => {
    ctx = await setupLiveExamContext()
  })

  test.beforeEach(async () => {
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
    endedId = await seedEndedPractice(ctx)
  })

  test.afterEach(async () => {
    await cleanupLiveExamFixtures(ctx.admin, ctx.studentId)
  })

  const replay = {
    get_report_correct_options: () =>
      ctx.student.rpc('get_report_correct_options', { p_session_id: endedId }),
    get_report_explanations: () =>
      ctx.student.rpc('get_report_explanations', { p_session_id: endedId }),
    get_report_answer_keys: () =>
      ctx.student.rpc('get_report_answer_keys', { p_session_id: endedId }),
    finish_quiz_session: () =>
      ctx.student.rpc('finish_quiz_session', {
        p_session_id: endedId,
        p_device_id: SEED_DEVICE_ID,
      }),
  }

  const progress = async () => {
    const { data, error } = await ctx.student.rpc('get_quiz_progress', { p_session_id: endedId })
    expect(error).toBeNull()
    expect(data).not.toBeNull()
    return data as { status: string; mode: string; answers: { question_id: string }[] }
  }

  const explanations = async () => {
    const ids = ctx.questions.map((q) => q.id)
    const { data, error } = await ctx.student.rpc('get_quiz_questions', { p_question_ids: ids })
    expect(error).toBeNull()
    expect(Array.isArray(data)).toBe(true)
    const rows = data as { id: string; explanation_text: string | null }[]
    return new Map(rows.map((r) => [r.id, r.explanation_text]))
  }

  const sortedIds = () => ctx.questions.map((q) => q.id).sort()

  test('QV: an ended session cannot be re-read as an answer key while an internal exam is live', async () => {
    const [right, wrong] = ctx.questions
    // CONTROL: a live mock exam leaves every report reader open.
    const mockId = await insertOpenSession(ctx, 'mock_exam')
    const keys = await replay.get_report_correct_options()
    expect(keys.error).toBeNull()
    const keyRows = keys.data as { question_id: string; correct_option_id: string }[]
    expect(new Map(keyRows.map((r) => [r.question_id, r.correct_option_id]))).toEqual(
      new Map([
        [right.id, right.key],
        [wrong.id, wrong.key],
      ]),
    )
    const expl = await replay.get_report_explanations()
    expect(expl.error).toBeNull()
    const explRows = expl.data as { question_id: string; explanation_text: string }[]
    expect(new Map(explRows.map((r) => [r.question_id, r.explanation_text]))).toEqual(
      new Map(ctx.questions.map((q) => [q.id, q.explanation])),
    )
    const refinish = await replay.finish_quiz_session()
    expect(refinish.error).toBeNull()
    expect(refinish.data).toMatchObject({ total_questions: 2, correct_count: 1 })
    expect((await replay.get_report_answer_keys()).error).toBeNull()
    expect((await progress()).answers.map((a) => a.question_id).sort()).toEqual(sortedIds())
    const { error: endErr } = await ctx.admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', mockId)
    expect(endErr).toBeNull()
    // CONTROL: with no exam live get_quiz_questions returns the explanations.
    expect(await explanations()).toEqual(new Map(ctx.questions.map((q) => [q.id, q.explanation])))

    const liveId = await insertOpenSession(ctx, 'internal_exam')
    for (const [name, call] of Object.entries(replay)) {
      const { data, error } = await call()
      expect(error?.message ?? '', name).toMatch(LIVE)
      expect(data ?? null, name).toBeNull()
    }
    expect(await progress()).toMatchObject({ status: 'ended', mode: 'quick_quiz', answers: [] })
    expect(await explanations()).toEqual(new Map(ctx.questions.map((q) => [q.id, null])))
    // The live exam itself gives no key either.
    const own = await ctx.student.rpc('get_report_correct_options', { p_session_id: liveId })
    expect(own.error?.message ?? '').toMatch(/not completed/)
  })

  /** Row count per history surface, read with the student's own token. */
  const historyCounts = async (): Promise<Record<string, number>> => {
    const ids = ctx.questions.map((q) => q.id)
    const read = async (table: string, owner: string | null) => {
      const base = ctx.student.from(table).select('*')
      const { data, error } = await (owner ? base.eq(owner, ctx.studentId) : base).limit(5)
      if (error) throw new Error(`${table}: ${error.message}`)
      return data.length
    }
    const filtered = await ctx.student.rpc('get_random_question_ids', {
      p_subject_id: ctx.questions[0].subjectId,
      p_topic_ids: [ctx.questions[0].topicId],
      p_subtopic_ids: null,
      p_count: 500,
      p_filters: ['incorrect'],
    })
    if (filtered.error) throw new Error(`get_random_question_ids: ${filtered.error.message}`)
    const embedded = await ctx.student
      .from('quiz_sessions')
      .select('id, quiz_session_answers(question_id)')
      .eq('id', endedId)
      .single()
    if (embedded.error) throw new Error(`embedded: ${embedded.error.message}`)
    return {
      quiz_session_answers: await read('quiz_session_answers', null),
      quiz_session_progress: await read('quiz_session_progress', 'student_id'),
      student_responses: await read('student_responses', 'student_id'),
      counted_student_responses: await read('counted_student_responses', 'student_id'),
      fsrs_cards: await read('fsrs_cards', 'student_id'),
      quiz_drafts: await read('quiz_drafts', 'student_id'),
      question_comments:
        (await ctx.student.from('question_comments').select('id').in('question_id', ids)).data
          ?.length ?? -1,
      incorrect_filter: (filtered.data as unknown[]).length,
      embedded_answers: embedded.data.quiz_session_answers.length,
    }
  }

  test('QW: direct reads of the history tables return no rows while an internal exam is live', async () => {
    await seedDraftAndComment(ctx)
    // CONTROL: every surface holds rows the student can read with no live exam.
    for (const [surface, n] of Object.entries(await historyCounts())) {
      expect(n, `control: ${surface}`).toBeGreaterThan(0)
    }
    await insertOpenSession(ctx, 'internal_exam')
    for (const [surface, n] of Object.entries(await historyCounts())) {
      expect(n, surface).toBe(0)
    }
  })

  test('QX: the student cannot end the live state of an internal exam to reopen the old answers', async () => {
    const patch = { deleted_at: new Date().toISOString() }
    const rawUpdate = (id: string, values: Record<string, unknown>) =>
      ctx.student.from('quiz_sessions').update(values).eq('id', id).select('id')
    const readRow = async (id: string) => {
      const { data, error } = await ctx.admin
        .from('quiz_sessions')
        .select('ended_at, deleted_at, saved_at, started_at, time_limit_seconds, mode')
        .eq('id', id)
        .single()
      if (error) throw new Error(`readRow: ${error.message}`)
      return data
    }
    // CONTROL: the same PATCH does change the student's own open practice session.
    const practiceId = await insertOpenSession(ctx, 'quick_quiz')
    await rawUpdate(practiceId, patch)
    expect((await readRow(practiceId)).deleted_at).not.toBeNull()

    const liveId = await insertOpenSession(ctx, 'internal_exam')
    const before = await readRow(liveId)
    expect(before).toMatchObject({ mode: 'internal_exam', ended_at: null, deleted_at: null })
    const past = new Date(Date.now() - 86_400_000).toISOString()
    for (const values of [
      patch,
      { started_at: past },
      { time_limit_seconds: 1 },
      { mode: 'quick_quiz' },
    ]) {
      const { data } = await rawUpdate(liveId, values)
      expect(data ?? []).toEqual([])
    }
    const device = { p_session_id: liveId, p_device_id: SEED_DEVICE_ID }
    const save = await ctx.student.rpc('save_quiz_for_later', device)
    expect(save.error?.message ?? '').toMatch(/unsupported_session_mode/)
    const discard = await ctx.student.rpc('discard_saved_quiz', { p_session_id: liveId })
    expect(discard.error).not.toBeNull()
    const overdue = await ctx.student.rpc('complete_overdue_exam_session', { p_session_id: liveId })
    expect(overdue.error?.message ?? '').toMatch(/not overdue/)

    expect(await readRow(liveId)).toEqual(before)
    expect((await replay.get_report_correct_options()).error?.message ?? '').toMatch(LIVE)
  })
})
