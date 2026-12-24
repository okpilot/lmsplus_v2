/**
 * Red Team Spec: what a live internal exam leaves open gives no answer (#2310)
 *
 * TQ (answer-oracle): the practice feedback functions and the resume give no answer key of the
 *     student's own saved practice quiz while an internal exam is live.
 * TR (answer-oracle): the score, count and event readers that stay open do not change when the
 *     student saves a right or a wrong answer in the live exam.
 * CONTROL: the open practice quiz gives the key; the finished exam changes the same readers.
 */

import { expect, test } from '@playwright/test'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { finishSeedSession, SEED_DEVICE_ID, saveSeedAnswers } from './helpers/finish-session'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'
import { E2E_REDTEAM_LIVE_EXAM_MARKER as MARKER } from './helpers/seed-markers'

const TAG = 'live-exam-open-readers-oracle'

test.describe('Red Team: the open readers during a live internal exam (#2310)', () => {
  let ctx: LiveExamContext

  test.beforeAll(async () => {
    ctx = await setupLiveExamContext()
  })

  test.beforeEach(async () => {
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
  })

  test.afterEach(async () => {
    // A saved quiz is already soft-deleted; without its save mark it leaves the limit of 20.
    const { data, error } = await ctx.admin
      .from('quiz_sessions')
      .update({ saved_at: null })
      .eq('student_id', ctx.studentId)
      .eq('config->>e2e_marker', MARKER)
      .not('saved_at', 'is', null)
      .select('id')
    if (data?.length) console.info(`[${TAG}] cleared ${data.length} save mark(s)`)
    await cleanupLiveExamFixtures(ctx.admin, ctx.studentId)
    if (error) throw new Error(`clear save marks: ${error.message}`)
  })

  test('TQ: a saved practice quiz gives no answer key while an internal exam is live', async () => {
    const [q] = ctx.questions
    const practiceId = await insertOpenSession(ctx, 'quick_quiz')
    const device = { p_session_id: practiceId, p_device_id: SEED_DEVICE_ID }
    const checkMc = () =>
      ctx.student.rpc('check_quiz_answer', {
        ...device,
        p_question_id: q.id,
        p_selected_option_id: q.key,
        p_time_spent_ms: 1000,
      })
    const checkOther = () =>
      ctx.student.rpc('check_non_mc_answer', {
        ...device,
        p_question_id: q.id,
        p_response_text: 'x',
        p_time_spent_ms: 1000,
      })
    const restored = () => ctx.student.rpc('get_restored_feedback', { p_session_id: practiceId })

    // CONTROL: the open practice quiz gives the key, now and when the page loads again.
    const graded = await checkMc()
    expect(graded.error).toBeNull()
    expect(graded.data).toMatchObject({ is_correct: true, correct_option_id: q.key })
    const feedback = await restored()
    expect(feedback.error).toBeNull()
    expect(feedback.data).toMatchObject({
      feedback: [{ question_id: q.id, is_correct: true, correct_option_id: q.key }],
    })
    // The session guards let the call through: only the question type stops it.
    expect((await checkOther()).error?.message).toBe('unsupported_question_type')

    const saved = await ctx.student.rpc('save_quiz_for_later', device)
    expect(saved.error).toBeNull()
    await insertOpenSession(ctx, 'internal_exam')

    const resumed = await ctx.student.rpc('resume_saved_quiz', device)
    expect(resumed.error?.message).toBe('another_session_active')
    const closedMc = await checkMc()
    expect(closedMc.error?.message).toBe('session not found or not owned by this student')
    expect(closedMc.data).toBeNull()
    const closedOther = await checkOther()
    expect(closedOther.error?.message).toBe('session not found or not owned by this student')
    expect(closedOther.data).toBeNull()
    const closedFeedback = await restored()
    expect(closedFeedback.error?.message).toBe('session_not_found')
    expect(closedFeedback.data).toBeNull()
  })

  /** What the student reads about own results, with the own token. */
  const readOpen = async (liveId: string) => {
    const activity = await ctx.student.rpc('get_daily_activity', {
      p_student_id: ctx.studentId,
      p_days: 2,
    })
    const scores = await ctx.student.rpc('get_subject_scores', {
      p_student_id: ctx.studentId,
      p_limit: 100,
    })
    const history = await ctx.student.rpc('list_my_internal_exam_history')
    const session = await ctx.student
      .from('quiz_sessions')
      .select('correct_count, score_percentage, passed, ended_at')
      .eq('id', liveId)
      .single()
    const events = await ctx.student
      .from('audit_events')
      .select('event_type, metadata')
      .eq('resource_id', liveId)
    for (const { error } of [activity, scores, history, session, events]) {
      if (error) throw new Error(`readOpen: ${error.message}`)
    }
    const days = activity.data as { correct: number; incorrect: number }[]
    const attempts = history.data as {
      id: string
      answered_count: number
      score_percentage: number | null
      passed: boolean | null
    }[]
    const attempt = attempts.find((a) => a.id === liveId)
    return {
      right: days.reduce((sum, d) => sum + Number(d.correct), 0),
      wrong: days.reduce((sum, d) => sum + Number(d.incorrect), 0),
      scores: scores.data as unknown[],
      attempt: attempt && {
        answered: attempt.answered_count,
        score: attempt.score_percentage,
        passed: attempt.passed,
      },
      session: session.data,
      events: events.data,
    }
  }

  test('TR: a right and a wrong answer in a live internal exam look the same in the open readers', async () => {
    const [first, second] = ctx.questions
    const wrongOption = first.key === 'a' ? 'b' : 'a'
    const save = (id: string, questionId: string, option: string) =>
      saveSeedAnswers(ctx.student, id, [
        { question_id: questionId, answer: { selected_option_id: option } },
      ])
    const liveId = await insertOpenSession(ctx, 'internal_exam')
    const before = await readOpen(liveId)
    expect(before.attempt).toEqual({ answered: 0, score: null, passed: null })
    expect(before.events).toEqual([])

    await save(liveId, first.id, wrongOption)
    expect(await readOpen(liveId)).toEqual(before)
    await save(liveId, first.id, first.key)
    expect(await readOpen(liveId)).toEqual(before)

    // CONTROL: the finished exam changes the same readers.
    await save(liveId, second.id, second.key === 'a' ? 'b' : 'a')
    const finished = await finishSeedSession(ctx.student, liveId)
    expect(finished.error).toBeNull()
    const after = await readOpen(liveId)
    expect(after.right).toBe(before.right + 1)
    expect(after.wrong).toBe(before.wrong + 1)
    expect(after.scores).not.toEqual(before.scores)
    expect(after.attempt).toEqual({ answered: 2, score: 50, passed: false })
    expect(after.session).toMatchObject({ correct_count: 1, score_percentage: 50, passed: false })
    expect(after.events).toMatchObject([
      { event_type: 'internal_exam.completed', metadata: { correct_count: 1, score: 50 } },
    ])
  })
})
