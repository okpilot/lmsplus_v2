// zod 4.6.7 runs the length checks also after the type check failed. A `length`
// that has no primitive value then makes `safeParse` throw. The repo patches zod
// for this. Remove the patch when a zod version passes this file without it (#2383).
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import * as zodModule from 'zod'
import { CheckNonMcAnswerSchema } from '@/app/app/quiz/actions/check-non-mc-answer-schema'
import { diagramIdSchema } from '@/app/app/quiz/actions/diagram-mapping-schema'

const requiredZod = createRequire(import.meta.url)('zod') as typeof zodModule

const HOSTILE_VALUES: unknown[] = [
  { length: Object.create(null) },
  { length: [Object.create(null)] },
  JSON.parse('{"length":[{"toString":1,"valueOf":1}]}'),
]

// A throw becomes a result, so that the test fails on the comparison.
function outcome(schema: zodModule.ZodType, value: unknown) {
  try {
    const result = schema.safeParse(value)
    if (result.success) return { data: result.data }
    return { codes: result.error.issues.map((issue) => issue.code) }
  } catch (error) {
    return { thrown: String(error) }
  }
}

describe.each([
  ['the imported zod', zodModule.z],
  ['the required zod', requiredZod.z],
])('a value with a hostile length, checked by %s', (_copy, z) => {
  it.each([
    ['a string with a minimum length', z.string().min(1)],
    ['a string with a maximum length', z.string().max(5)],
    ['a string with an exact length', z.string().length(3)],
    ['a list with a minimum length', z.array(z.string()).min(1)],
    ['a list with a maximum length', z.array(z.string()).max(5)],
    ['a list with an exact length', z.array(z.string()).length(3)],
  ])('is refused as the wrong type for %s', (_kind, schema) => {
    expect(HOSTILE_VALUES.map((value) => outcome(schema, value))).toEqual([
      { codes: ['invalid_type'] },
      { codes: ['invalid_type'] },
      { codes: ['invalid_type'] },
    ])
  })
})

describe('the length checks on normal values', () => {
  const { z } = zodModule
  const text = z.string().trim().min(1).max(5)
  const list = z.array(z.string()).min(1).max(2)

  it.each([
    ['trims and accepts a string', text, ' ab ', { data: 'ab' }],
    ['refuses an empty string as too small', text, '', { codes: ['too_small'] }],
    ['refuses a long string as too big', text, 'abcdefghi', { codes: ['too_big'] }],
    ['refuses a number as the wrong type', text, 5, { codes: ['invalid_type'] }],
    ['accepts a list', list, ['a'], { data: ['a'] }],
    ['refuses an empty list as too small', list, [], { codes: ['too_small'] }],
    ['refuses a long list as too big', list, ['a', 'b', 'c'], { codes: ['too_big'] }],
    [
      'still measures a value with a number as its length',
      z.string().min(3),
      ['a'],
      { codes: ['invalid_type', 'too_small'] },
    ],
  ])('%s', (_name, schema, value, expected) => {
    expect(outcome(schema, value)).toEqual(expected)
  })
})

describe('the inputs that made the property tests fail in CI', () => {
  it.each([
    ['a typed answer', CheckNonMcAnswerSchema, { responseText: { length: Object.create(null) } }],
    ['a diagram id', diagramIdSchema, { length: [Object.create(null)] }],
  ])('refuses the input for %s without a throw', (_name, schema, value) => {
    expect(() => schema.safeParse(value)).not.toThrow()
    expect(schema.safeParse(value).success).toBe(false)
  })
})
