/**
 * Red Team Spec: direct read of the explanation columns during a live internal exam (#1397) — RA
 *
 * RA (answer-oracle): a student with a live internal exam selects explanation_text of that exam's own
 *     questions from `questions`. get_quiz_questions withholds it; the direct read must too.
 */

import { expect, test } from '@playwright/test'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'

test.describe('Red Team: direct explanation read during a live internal exam (#1397)', () => {
  let ctx: LiveExamContext

  test.beforeAll(async () => {
    ctx = await setupLiveExamContext()
  })

  test.beforeEach(async () => {
    await clearOpenSessions(ctx.admin, ctx.studentId, 'live-exam-direct-explanation-read')
  })

  test.afterEach(async () => {
    await cleanupLiveExamFixtures(ctx.admin, ctx.studentId)
  })

  test('RA: the questions table returns no row while the live internal exam runs', async () => {
    const ids = ctx.questions.map((q) => q.id)
    // CONTROL: the rows are readable before the live exam session exists.
    const before = await ctx.student.from('questions').select('id').in('id', ids)
    expect(before.error).toBeNull()
    expect(before.data).toHaveLength(2)

    await insertOpenSession(ctx, 'internal_exam')

    const keyFree = await ctx.student.from('questions').select('id').in('id', ids)
    expect(keyFree.error).toBeNull()
    expect(keyFree.data).toEqual([])

    const explanations = await ctx.student
      .from('questions')
      .select('id, explanation_text, explanation_image_url')
      .in('id', ids)
    expect(explanations.data).toBeNull()
    expect(explanations.error?.code).toBe('42501')
  })
})
