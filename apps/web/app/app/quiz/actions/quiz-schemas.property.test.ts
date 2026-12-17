import fc from 'fast-check'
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

// Inputs shaped like the real payloads, with hostile leaf values.
const hostileLeaf = fc.oneof(anyValue, fc.string({ unit: 'binary', maxLength: 600 }))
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
  it('returns a result for arbitrary values without throwing', () => {
    fc.assert(
      fc.property(anyValue, (v) => {
        expect(typeof schema.safeParse(v).success).toBe('boolean')
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('returns a result for payload-shaped objects with hostile leaves without throwing', () => {
    fc.assert(
      fc.property(shapedInput, (v) => {
        expect(typeof schema.safeParse(v).success).toBe('boolean')
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

describe('accepted values keep their documented bounds', () => {
  it('TimeSpentMs accepts only integers from 0 to 24 h', () => {
    const times = fc.oneof(
      anyValue,
      fc.double({ noNaN: false }),
      fc.integer({ min: -10, max: 90_000_000 }),
    )
    fc.assert(
      fc.property(times, (v) => {
        const r = TimeSpentMs.safeParse(v)
        const ok = !r.success || (Number.isInteger(r.data) && r.data >= 0 && r.data <= 86_400_000)
        expect(ok).toBe(true)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('ResponseTextField accepts only trimmed text of 1 to 500 characters', () => {
    fc.assert(
      fc.property(fc.oneof(anyValue, fc.string({ unit: 'binary', maxLength: 600 })), (v) => {
        const r = ResponseTextField.safeParse(v)
        const ok =
          !r.success || (r.data === r.data.trim() && r.data.length >= 1 && r.data.length <= 500)
        expect(ok).toBe(true)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('OrderField accepts only duplicate-free id lists', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 4 }), { maxLength: 12 }), (ids) => {
        const r = OrderField.safeParse(ids)
        const ok = !r.success || new Set(r.data).size === r.data.length
        expect(ok).toBe(true)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
