import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireRpcResult } from './guards'
import { orderingItem } from './ordering-item-id'
import { type ProgressFixture, setupProgressFixture, startPractice } from './quiz-progress-fixture'

// Ordering grade through check_non_mc_answer (authenticated student client): one RPC per case.

const RUNS = 25
const ITEMS = [
  'alpha call',
  'bravo call',
  'charlie call',
  'delta call',
  'echo call',
  'foxtrot call',
].map(orderingItem)
const CANONICAL = ITEMS.map((i) => i.id)

type Grade = { is_correct: boolean; correct_order: string[] | null }

describe('check_non_mc_answer ordering properties', () => {
  let f: ProgressFixture
  let sessionId = ''
  let questionId = ''

  beforeAll(async () => {
    f = await setupProgressFixture('gradeorder')
    const { data: src, error: srcErr } = await f.admin
      .from('questions')
      .select('organization_id, bank_id, subject_id, topic_id, difficulty, status, created_by')
      .eq('id', f.orderingId)
      .single()
    if (srcErr) throw new Error(`read ordering question: ${srcErr.message}`)
    const { data, error } = await f.admin
      .from('questions')
      .insert({
        ...requireRpcResult<Record<string, unknown>>(src, 'questions select'),
        question_type: 'ordering',
        question_text: 'Property sequence',
        ordering_items: ITEMS,
        explanation_text: 'Property explanation',
      })
      .select('id')
      .single()
    if (error) throw new Error(`insert ordering question: ${error.message}`)
    questionId = requireRpcResult<{ id: string }>(data, 'questions insert').id
    sessionId = await startPractice(f, 'quick_quiz', [questionId])
  })

  afterAll(async () => {
    await f?.teardown()
  })

  async function grade(order: string[]): Promise<Grade> {
    const { data, error } = await f.student.rpc('check_non_mc_answer', {
      p_question_id: questionId,
      p_session_id: sessionId,
      p_order: order,
    })
    if (error) throw new Error(error.message)
    return requireRpcResult<Grade>(data, 'check_non_mc_answer')
  }

  it('scores the canonical order as correct', async () => {
    expect((await grade(CANONICAL)).is_correct).toBe(true)
  })

  it('scores a permutation as correct only when it is the canonical order', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(CANONICAL, {
          minLength: CANONICAL.length,
          maxLength: CANONICAL.length,
        }),
        async (order) => {
          const identical = order.every((id, i) => id === CANONICAL[i])
          const result = await grade(order)
          expect(result.is_correct).toBe(identical)
          expect(result.correct_order).toEqual(CANONICAL)
        },
      ),
      { numRuns: RUNS },
    )
  }, 120_000)
})
