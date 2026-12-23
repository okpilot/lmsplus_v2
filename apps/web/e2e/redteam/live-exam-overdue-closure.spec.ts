/**
 * Red Team Spec: an overdue internal exam keeps the old answers closed until it is closed (#2207)
 *
 * SL (answer-oracle): past its deadline, an unsettled internal exam still closes the report
 *     readers and the direct history reads.
 * SM (mass-assignment): the student cannot change an input of private.live_exam_mode()
 *     (session deleted_at, ended_at, organization_id, student_id, extra_seconds; own users.full_name,
 *     users.role, users.organization_id, users.deleted_at) to make the overdue exam "not live".
 * CONTROL: an overdue mock exam leaves the reads open; the student's own settlement reopens them;
 *     the deleted_at PATCH lands on an open practice row; the users.full_name PATCH lands
 *     while no exam is live.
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
import { seedRedTeamUsers } from './helpers/seed-users'

const TAG = 'live-exam-overdue-closure'
const LIVE = /live_exam_in_progress/
const TWO_HOURS_AGO = () => new Date(Date.now() - 2 * 3_600_000).toISOString()

test.describe('Red Team: an overdue internal exam keeps the old answers closed (#2207)', () => {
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

  /** Opens a session of `mode` whose deadline (3600 s + grace) passed one hour ago. */
  const insertOverdue = async (mode: 'mock_exam' | 'internal_exam'): Promise<string> => {
    const id = await insertOpenSession(ctx, mode)
    const { error } = await ctx.admin
      .from('quiz_sessions')
      .update({ started_at: TWO_HOURS_AGO() })
      .eq('id', id)
    if (error) throw new Error(`insertOverdue ${mode}: ${error.message}`)
    return id
  }

  /** What the student reads of the ended practice session: the key RPC and two history tables. */
  const readHistory = async () => {
    const keys = await ctx.student.rpc('get_report_correct_options', { p_session_id: endedId })
    const answers = await ctx.student
      .from('quiz_session_answers')
      .select('question_id')
      .eq('session_id', endedId)
    const responses = await ctx.student
      .from('student_responses')
      .select('question_id')
      .eq('session_id', endedId)
    if (answers.error) throw new Error(`quiz_session_answers: ${answers.error.message}`)
    if (responses.error) throw new Error(`student_responses: ${responses.error.message}`)
    return {
      keysError: keys.error?.message ?? null,
      keyCount: Array.isArray(keys.data) ? keys.data.length : 0,
      answerCount: answers.data.length,
      responseCount: responses.data.length,
    }
  }

  const OPEN = { keysError: null, keyCount: 2, answerCount: 2, responseCount: 2 }

  const expectClosed = async () => {
    const h = await readHistory()
    expect(h.keysError ?? '').toMatch(LIVE)
    expect(h).toMatchObject({ keyCount: 0, answerCount: 0, responseCount: 0 })
  }

  test('SL: an unsettled internal exam past its deadline keeps the old answers closed', async () => {
    // CONTROL: a mock exam past its deadline is not live; every read is open.
    const mockId = await insertOverdue('mock_exam')
    expect(await readHistory()).toEqual(OPEN)
    const { error: endMock } = await ctx.admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', mockId)
    expect(endMock).toBeNull()

    const liveId = await insertOverdue('internal_exam')
    await expectClosed()
    const { data: live, error: liveErr } = await ctx.student.rpc('get_live_internal_exam')
    expect(liveErr).toBeNull()
    expect(live).toEqual([{ session_id: liveId }])

    // CONTROL: the student's own settlement closes the exam and reopens the reads.
    const settle = await ctx.student.rpc('complete_overdue_exam_session', { p_session_id: liveId })
    expect(settle.error).toBeNull()
    expect(await readHistory()).toEqual(OPEN)
  })

  test('SM: the student cannot change a live-exam input to make an overdue internal exam not live', async () => {
    const { data: me, error: meErr } = await ctx.admin
      .from('users')
      .select('full_name, role, organization_id')
      .eq('id', ctx.studentId)
      .single()
    if (meErr || !me) throw new Error(`read users: ${meErr?.message}`)
    const { otherOrgId } = await seedRedTeamUsers()

    /** The service role writes the old name back. */
    const restoreName = async () => {
      const { data, error } = await ctx.admin
        .from('users')
        .update({ full_name: me.full_name })
        .eq('id', ctx.studentId)
        .select('full_name')
      if (error || !data?.length)
        throw new Error(`restore full_name: ${error?.message ?? 'no row'}`)
    }
    const patchName = (full_name: string) =>
      ctx.student.from('users').update({ full_name }).eq('id', ctx.studentId).select('full_name')

    try {
      // CONTROL: without a live exam the student's own users.full_name PATCH lands.
      const name = await patchName(`${me.full_name ?? ''} SM`)
      expect(name.data).toEqual([{ full_name: `${me.full_name ?? ''} SM` }])
      await restoreName()

      // CONTROL: the deleted_at PATCH lands on the student's open practice row.
      const practiceId = await insertOpenSession(ctx, 'quick_quiz')
      const ctl = await ctx.student
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', practiceId)
        .select('id')
      expect(ctl.data).toEqual([{ id: practiceId }])

      const liveId = await insertOverdue('internal_exam')
      const readRow = async () => {
        const { data, error } = await ctx.admin
          .from('quiz_sessions')
          .select('ended_at, deleted_at, organization_id, student_id, extra_seconds')
          .eq('id', liveId)
          .single()
        if (error) throw new Error(`readRow: ${error.message}`)
        return data
      }
      const before = await readRow()
      for (const values of [
        { deleted_at: new Date().toISOString() },
        { ended_at: new Date().toISOString() },
        { organization_id: otherOrgId },
        { student_id: '00000000-0000-4000-a000-000000000000' },
        { extra_seconds: -7200 },
      ]) {
        const { data } = await ctx.student
          .from('quiz_sessions')
          .update(values)
          .eq('id', liveId)
          .select('id')
        expect(data ?? [], JSON.stringify(values)).toEqual([])
      }
      expect(await readRow()).toEqual(before)

      const liveName = await patchName(`${me.full_name ?? ''} SM live`)
      expect(liveName.error?.message).toMatch(LIVE)
      const { data: stored } = await ctx.admin
        .from('users')
        .select('full_name')
        .eq('id', ctx.studentId)
        .single()
      expect(stored).toEqual({ full_name: me.full_name })
      for (const values of [
        { role: 'instructor' },
        { organization_id: otherOrgId },
        { deleted_at: new Date().toISOString() },
      ]) {
        const { error } = await ctx.student.from('users').update(values).eq('id', ctx.studentId)
        expect(error, JSON.stringify(values)).not.toBeNull()
      }
    } finally {
      await restoreName()
    }
    const { data: after } = await ctx.admin
      .from('users')
      .select('full_name, role, organization_id')
      .eq('id', ctx.studentId)
      .single()
    expect(after).toEqual(me)
    await expectClosed()
  })
})
