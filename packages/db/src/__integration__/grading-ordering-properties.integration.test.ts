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

  async function gradeRaw(order: unknown) {
    return f.student.rpc('check_non_mc_answer', {
      p_question_id: questionId,
      p_session_id: sessionId,
      p_order: order,
    })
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

  const id = fc.constantFrom(...CANONICAL)
  const junkId = fc.string({ maxLength: 40 }).filter((x) => !x.includes('\u0000'))
  const shortList = fc
    .integer({ min: 0, max: CANONICAL.length - 1 })
    .chain((n) => fc.shuffledSubarray(CANONICAL, { minLength: n, maxLength: n }))
  const longList = fc
    .tuple(
      fc.shuffledSubarray(CANONICAL, { minLength: CANONICAL.length, maxLength: CANONICAL.length }),
      fc.array(fc.oneof(id, junkId), { minLength: 1, maxLength: 30 }),
    )
    .map(([a, b]) => [...a, ...b])
  const duplicateList = fc
    .tuple(fc.nat(CANONICAL.length - 1), fc.nat(CANONICAL.length - 1))
    .filter(([i, j]) => i !== j)
    .map(([i, j]) => CANONICAL.map((v, k) => (k === i ? (CANONICAL[j] as string) : v)))
  const unknownList = fc
    .tuple(
      fc.nat(CANONICAL.length - 1),
      junkId.filter((x) => !CANONICAL.includes(x)),
    )
    .map(([i, x]) => CANONICAL.map((v, k) => (k === i ? x : v)))
  const canonicalPrefix = fc
    .integer({ min: 0, max: CANONICAL.length - 1 })
    .map((n) => CANONICAL.slice(0, n))
  const canonicalPlusExtra = fc
    .array(id, { minLength: 1, maxLength: 5 })
    .map((e) => [...CANONICAL, ...e])

  it('scores every non-canonical string list false and still returns the canonical order', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          shortList,
          canonicalPrefix,
          longList,
          canonicalPlusExtra,
          duplicateList,
          unknownList,
        ),
        async (order) => {
          const result = await grade(order)
          expect(result.is_correct).toBe(false)
          expect(result.correct_order).toEqual(CANONICAL)
        },
      ),
      { numRuns: RUNS },
    )
  }, 120_000)

  it('rejects a list with a non-string element with P0001 only', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.nat(CANONICAL.length - 1),
        fc.constantFrom<unknown>(null, 7, true, {}, []),
        async (i, bad) => {
          const order = CANONICAL.map((v, k) => (k === i ? bad : v))
          const { error } = await gradeRaw(order)
          expect(error?.code).toBe('P0001')
          expect(error?.message).toContain('invalid_answer')
        },
      ),
      { numRuns: RUNS },
    )
  }, 120_000)
})
