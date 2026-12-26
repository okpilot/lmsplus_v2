import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  BlankAnswersField,
  CheckNonMcAnswerSchema,
  OrderField,
  ResponseTextField,
  TimeSpentMs,
} from './check-non-mc-answer-schema'
import { DiagramMappingSchema, diagramIdSchema } from './diagram-mapping-schema'
import { ClaimInput, SaveAnswerInput, SavePositionInput } from './quiz-progress-schema'

const NUM_RUNS = 1500

const schemas = {
  TimeSpentMs,
  ResponseTextField,
  BlankAnswersField,
  OrderField,
  CheckNonMcAnswerSchema,
  diagramIdSchema,
  DiagramMappingSchema,
  SaveAnswerInput,
  SavePositionInput,
  ClaimInput,
} as const

const anyValue = fc.anything({
  withBigInt: true,
  withBoxedValues: true,
  withDate: true,
  withMap: true,
  withNullPrototype: true,
  withObjectString: true,
  withSet: true,
  withTypedArray: true,
  withSparseArray: true,
})

const UUID = '00000000-0000-4000-a000-000000000011'

// Zod measures string length in code points, so astral characters (surrogate pairs) count once.
const codePoints = (s: string) => Array.from(s).length
const LIMIT_UNITS = ['a', 'b', ' ', '\t', 'é', '\u{1F600}', '\u{1F9D1}']
// Strings of 490 to 520 code points: either side of the 500-character limit.
const aroundLimit = fc
  .integer({ min: 490, max: 520 })
  .chain((n) =>
    fc
      .array(fc.constantFrom(...LIMIT_UNITS), { minLength: n, maxLength: n })
      .map((u) => u.join('')),
  )
const longText = fc.string({ unit: 'binary', maxLength: 600, size: 'max' })

// Inputs shaped like the real payloads, with hostile leaf values.
const hostileLeaf = fc.oneof(anyValue, longText, aroundLimit)
const shapedInput = fc.record(
  {
    questionId: fc.oneof(fc.constant(UUID), hostileLeaf),
    sessionId: fc.oneof(fc.constant(UUID), hostileLeaf),
    deviceId: fc.oneof(fc.constant(UUID), hostileLeaf),
    timeSpentMs: hostileLeaf,
    responseText: hostileLeaf,
    blankAnswers: hostileLeaf,
    order: hostileLeaf,
    mapping: hostileLeaf,
    answer: hostileLeaf,
    currentIndex: hostileLeaf,
    pinnedQuestionIds: hostileLeaf,
    leaving: hostileLeaf,
  },
  { requiredKeys: [] },
)

describe.each(Object.entries(schemas))('%s safeParse', (_name, schema) => {
  it('returns a result for arbitrary values without throwing', async () => {
    await fc.assert(
      fc.property(anyValue, (v) => {
        expect(typeof schema.safeParse(v).success).toBe('boolean')
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('returns a result for payload-shaped objects with hostile leaves without throwing', async () => {
    await fc.assert(
      fc.property(shapedInput, (v) => {
        expect(typeof schema.safeParse(v).success).toBe('boolean')
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

describe('accepted values keep their documented bounds', () => {
  it('TimeSpentMs accepts only integers from 0 to 24 h', async () => {
    const times = fc.oneof(
      anyValue,
      fc.double({ noNaN: false }),
      fc.integer({ min: -10, max: 90_000_000 }),
    )
    await fc.assert(
      fc.property(times, (v) => {
        const r = TimeSpentMs.safeParse(v)
        const ok = !r.success || (Number.isInteger(r.data) && r.data >= 0 && r.data <= 86_400_000)
        expect(ok).toBe(true)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('ResponseTextField accepts only trimmed text of 1 to 500 characters', async () => {
    await fc.assert(
      fc.property(fc.oneof(anyValue, longText, aroundLimit), (v) => {
        const r = ResponseTextField.safeParse(v)
        const ok =
          !r.success ||
          (r.data === r.data.trim() && codePoints(r.data) >= 1 && codePoints(r.data) <= 500)
        expect(ok).toBe(true)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('ResponseTextField accepts text exactly when its trimmed length is 1 to 500 characters', async () => {
    await fc.assert(
      fc.property(fc.oneof(longText, aroundLimit), (v) => {
        const length = codePoints(v.trim())
        expect(ResponseTextField.safeParse(v).success).toBe(length >= 1 && length <= 500)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('OrderField accepts only duplicate-free id lists', async () => {
    await fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 4 }), { maxLength: 12 }), (ids) => {
        const r = OrderField.safeParse(ids)
        const ok = !r.success || new Set(r.data).size === r.data.length
        expect(ok).toBe(true)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
