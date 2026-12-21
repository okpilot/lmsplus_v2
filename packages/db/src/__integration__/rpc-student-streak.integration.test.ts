import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireRpcRows } from './guards'
import { type ProgressFixture, setupProgressFixture } from './quiz-progress-fixture'

// One UTC-day anchor for the whole file.
const ANCHOR_MS = Math.floor(Date.now() / 86_400_000) * 86_400_000
const noonDaysAgo = (days: number) =>
  new Date(ANCHOR_MS - days * 86_400_000 + 12 * 3_600_000).toISOString()

describe('get_student_streak', () => {
  let f: ProgressFixture

  async function streakOf(client: SupabaseClient) {
    const { data, error } = await client.rpc('get_student_streak')
    expect(error).toBeNull()
    return requireRpcRows<{ current_streak: number; best_streak: number }>(
      data,
      'get_student_streak',
    )
  }

  beforeAll(async () => {
    f = await setupProgressFixture('streak')
    // Each row has its own question: rows without a session are unique by question, for all students.
    const answers = [
      { student_id: f.studentId, question_id: f.mcIds[0], created_at: noonDaysAgo(1) },
      { student_id: f.studentId, question_id: f.mcIds[1], created_at: noonDaysAgo(2) },
      { student_id: f.otherStudentId, question_id: f.mcIds[2], created_at: noonDaysAgo(2) },
    ]
    const { error } = await f.admin.from('student_responses').insert(
      answers.map((a) => ({
        ...a,
        organization_id: f.orgId,
        selected_option_id: 'b',
        is_correct: true,
        response_time_ms: 1000,
      })),
    )
    if (error) throw new Error(`seed responses: ${error.message}`)
  })

  afterAll(async () => {
    await f?.teardown()
  })

  it('keeps the current streak when the last answer was yesterday', async () => {
    expect(await streakOf(f.student)).toEqual([{ current_streak: 2, best_streak: 2 }])
  })

  it('ends the current streak when the last answer was two days ago', async () => {
    expect(await streakOf(f.other)).toEqual([{ current_streak: 0, best_streak: 1 }])
  })
})
