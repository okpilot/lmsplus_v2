import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireRpcRows } from './guards'
import { psql } from './psql'
import { type ProgressFixture, setupProgressFixture } from './quiz-progress-fixture'

describe('get_student_streak', () => {
  let f: ProgressFixture

  // One transaction: the insert and the function read the same now(), also when the run crosses midnight.
  function streakAfter(studentId: string, daysAgo: number[]) {
    // Each row has its own question: rows without a session are unique by question.
    const rows = daysAgo.map(
      (days, i) =>
        `('${f.orgId}', '${studentId}', '${f.mcIds[i]}', 'b', true, 1000,
          ((now() AT TIME ZONE 'UTC')::date - ${days} + time '12:00') AT TIME ZONE 'UTC')`,
    )
    const { out, err } = psql(`
BEGIN;
INSERT INTO public.student_responses
  (organization_id, student_id, question_id, selected_option_id, is_correct, response_time_ms, created_at)
  VALUES ${rows.join(', ')};
SELECT set_config('request.jwt.claims', '{"sub":"${studentId}","role":"authenticated"}', true) \\g /dev/null
SET LOCAL ROLE authenticated;
SELECT json_agg(s) FROM public.get_student_streak() s;
ROLLBACK;
`)
    expect(err).toBe('')
    return requireRpcRows<{ current_streak: number; best_streak: number }>(
      JSON.parse(out),
      'get_student_streak',
    )
  }

  beforeAll(async () => {
    f = await setupProgressFixture('streak')
  })

  afterAll(async () => {
    await f?.teardown()
  })

  it('keeps the current streak when the last answer was yesterday', () => {
    expect(streakAfter(f.studentId, [1, 2])).toEqual([{ current_streak: 2, best_streak: 2 }])
  })

  it('ends the current streak when the last answer was two days ago', () => {
    expect(streakAfter(f.otherStudentId, [2])).toEqual([{ current_streak: 0, best_streak: 1 }])
  })
})
