// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { insertExtraQuestion } from './finish-fixture'
import { requireRpcResult } from './guards'
import { type ProgressFixture, setupProgressFixture, startPractice } from './quiz-progress-fixture'

// Dialog-fill grade through check_non_mc_answer (authenticated student client): one RPC per case.

const RUNS = 25
const INDEXES = [0, 7, 9999]
const CANONICAL = ['cleared', 'runway three one', 'wind calm']
const SYNONYMS = [['cleared to land'], [], ['calm']]

type Grade = { is_correct: boolean; blanks: Array<{ index: number; is_correct: boolean }> }
type Entry = { blank_index: number; response_text: string }

// Only transformations that normalize_answer removes.
const transform = fc.constantFrom(
  (t: string) => t,
  (t: string) => t.toUpperCase(),
  (t: string) => t.replace(/ /g, '   '),
  (t: string) => `  ${t}  `,
  (t: string) => `${t}.`,
  (t: string) => `${t},`,
)
const entryFor = (slot: number): fc.Arbitrary<Entry> =>
  fc
    .tuple(fc.constantFrom(CANONICAL[slot] as string, ...(SYNONYMS[slot] as string[])), transform)
    .map(([text, fn]) => ({ blank_index: INDEXES[slot] as number, response_text: fn(text) }))
const correctEntries = fc.tuple(entryFor(0), entryFor(1), entryFor(2)).chain((all) =>
  fc.array(fc.constantFrom(...all), { maxLength: 3 }).chain((extra) =>
    fc.shuffledSubarray([...all, ...extra], {
      minLength: all.length + extra.length,
      maxLength: all.length + extra.length,
    }),
  ),
)
const slot = fc.integer({ min: 0, max: 2 })
const missing = fc
  .tuple(correctEntries, slot)
  .map(([entries, s]) => entries.filter((e) => e.blank_index !== INDEXES[s]))
const wrong = fc
  .tuple(correctEntries, slot, fc.constantFrom('abort', 'zzzzz', 'taxi holding'))
  .map(([entries, s, word]) => {
    const kept = entries.filter((e) => e.blank_index !== INDEXES[s])
    return [...kept, { blank_index: INDEXES[s] as number, response_text: word }]
  })

// Non-ASCII digits as blank_index are excluded: _answer_feedback raises a raw 22P02 for them (#2187).
const junkIndex = fc.oneof(
  fc.integer({ min: -5, max: 99_999 }),
  fc.string({ maxLength: 8 }),
  fc.constantFrom<unknown>('1.5', '-1', '1e2', '007', ' 7', null, true, {}, []),
)
const junkText = fc.oneof(
  fc.string({ maxLength: 20 }).filter((x) => !x.includes('\u0000')),
  fc.constantFrom<unknown>(null, 7, {}, []),
)
const junkValue = fc.jsonValue().filter((v) => !JSON.stringify(v).includes('\\u0000'))
const junkBlanks = fc.oneof(
  junkValue,
  fc.array(fc.oneof(junkValue, fc.record({ blank_index: junkIndex, response_text: junkText })), {
    maxLength: 6,
  }),
)

describe('check_non_mc_answer dialog_fill properties', () => {
  let f: ProgressFixture
  let sessionId = ''
  let questionId = ''

  beforeAll(async () => {
    f = await setupProgressFixture('gradedialog')
    questionId = await insertExtraQuestion(f, {
      question_type: 'dialog_fill',
      question_text: 'Property dialog',
      dialog_template: '[atc] {{0|cleared}} {{7|runway three one}} {{9999|wind calm}}',
      blanks_config: INDEXES.map((index, i) => ({
        index,
        canonical: CANONICAL[i],
        synonyms: SYNONYMS[i],
      })),
    })
    sessionId = await startPractice(f, 'quick_quiz', [questionId])
  })

  afterAll(async () => {
    await f?.teardown()
  })

  const gradeBlanks = (blanks: unknown) =>
    f.student.rpc('check_non_mc_answer', {
      p_question_id: questionId,
      p_session_id: sessionId,
      p_blank_answers: blanks,
    })

  it('scores canonical and synonym answers, in any order and variant, as correct', async () => {
    await fc.assert(
      fc.asyncProperty(correctEntries, async (entries) => {
        const { data, error } = await gradeBlanks(entries)
        expect(error).toBeNull()
        const grade = requireRpcResult<Grade>(data, 'check_non_mc_answer')
        expect(grade.is_correct).toBe(true)
        expect(grade.blanks.length).toBe(entries.length)
        expect(grade.blanks.every((b) => b.is_correct)).toBe(true)
      }),
      { numRuns: RUNS },
    )
  }, 120_000)

  it('scores a missing blank, a wrong blank or an empty list as incorrect', async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(missing, wrong, fc.constant<Entry[]>([])), async (entries) => {
        const { data, error } = await gradeBlanks(entries)
        expect(error).toBeNull()
        expect(requireRpcResult<Grade>(data, 'check_non_mc_answer').is_correct).toBe(false)
      }),
      { numRuns: RUNS },
    )
  }, 120_000)

  it('never fails with anything but P0001 for junk blank answers', async () => {
    await fc.assert(
      fc.asyncProperty(junkBlanks, async (blanks) => {
        const { error } = await gradeBlanks(blanks)
        if (error) expect(error.code).toBe('P0001')
      }),
      { numRuns: RUNS },
    )
  }, 120_000)

  it('rejects a blank_index outside the question with invalid_blank_index', async () => {
    const { error } = await gradeBlanks([{ blank_index: 5, response_text: 'x' }])
    expect(error?.code).toBe('P0001')
    expect(error?.message).toContain('invalid_blank_index')
  })

  // biome-ignore lint/suspicious/noSkippedTests: skipped until the grading helpers refuse these digits (#2187)
  it.skip('rejects a non-ASCII digit blank_index with P0001 invalid_blank_index (#2187)', async () => {
    const { error } = await gradeBlanks([{ blank_index: '١٢', response_text: 'x' }])
    expect(error?.code).toBe('P0001')
    expect(error?.message).toContain('invalid_blank_index')
  })
})
