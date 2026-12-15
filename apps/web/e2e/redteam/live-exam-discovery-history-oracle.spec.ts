/**
 * Red Team Spec: start_discovery as a history oracle during a live internal exam (#1397) — QZ
 *
 * QZ (answer-oracle): start_discovery draws its pool as the definer, so the RESTRICTIVE fsrs_cards
 *     policy does not apply, and an empty draw returns before the another_session_active check. The
 *     answer to p_filters ['incorrect'] must not depend on the closed history.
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

const TAG = 'live-exam-discovery-history-oracle'

test.describe('Red Team: start_discovery during a live internal exam (#1397)', () => {
  let ctx: LiveExamContext
  let topicIds: string[]
  let original: { id: string; last_was_correct: boolean | null }[] = []

  test.beforeAll(async () => {
    ctx = await setupLiveExamContext()
    topicIds = [ctx.questions[0].topicId]
  })

  test.beforeEach(async () => {
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
    await seedEndedPractice(ctx)
    const { data, error } = await ctx.admin
      .from('fsrs_cards')
      .select('id, last_was_correct')
      .eq('student_id', ctx.studentId)
    if (error) throw new Error(`fsrs read: ${error.message}`)
    original = data as typeof original
  })

  test.afterEach(async () => {
    const errors: string[] = []
    for (const row of original) {
      const { data, error } = await ctx.admin
        .from('fsrs_cards')
        .update({ last_was_correct: row.last_was_correct })
        .eq('id', row.id)
        .select('id')
      if (error) errors.push(`fsrs restore: ${error.message}`)
      else if (!data?.length) errors.push(`fsrs restore: no row ${row.id}`)
    }
    original = []
    try {
      await cleanupLiveExamFixtures(ctx.admin, ctx.studentId)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  const setCards = async (correct: boolean) => {
    const { data, error } = await ctx.admin
      .from('fsrs_cards')
      .update({ last_was_correct: correct })
      .eq('student_id', ctx.studentId)
      .select('id')
    if (error) throw new Error(`setCards: ${error.message}`)
    expect(data?.length ?? 0).toBeGreaterThan(0)
  }

  const probe = async () => {
    const { data, error } = await ctx.student.rpc('start_discovery', {
      p_subject_id: ctx.questions[0].subjectId,
      p_topic_ids: topicIds,
      p_subtopic_ids: null,
      p_count: 1,
      p_filters: ['incorrect'],
    })
    return { data: data ?? null, error: error?.message ?? null }
  }

  test('QZ: start_discovery answers the same for a right and a wrong history while an internal exam is live', async () => {
    await insertOpenSession(ctx, 'internal_exam')
    await setCards(true)
    const allCorrect = await probe()
    await setCards(false)
    const someWrong = await probe()
    expect(someWrong.error).toMatch(/another_session_active|live_exam_in_progress/)
    expect(allCorrect.error).toMatch(/another_session_active|live_exam_in_progress/)
    expect(allCorrect).toEqual(someWrong)
  })
})
