// zod 4.6.7 runs the length or size checks also after the type check failed. A
// `length` or `size` that has no primitive value then makes `safeParse` throw. The
// repo patches zod for this. Remove the patch when a zod version passes this file
// without it (#2383).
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

const HOSTILE_SIZE_VALUES: unknown[] = [
  { size: Object.create(null) },
  { size: [Object.create(null)] },
  JSON.parse('{"size":[{"toString":1,"valueOf":1}]}'),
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

describe.each([
  ['the imported zod', zodModule.z],
  ['the required zod', requiredZod.z],
])('a value with a hostile size, checked by %s', (_copy, z) => {
  it.each([
    ['a set with a minimum size', z.set(z.string()).min(1)],
    ['a set with a maximum size', z.set(z.string()).max(5)],
    ['a set with an exact size', z.set(z.string()).size(3)],
    ['a map with a minimum size', z.map(z.string(), z.string()).min(1)],
    ['a file with a maximum size', z.file().max(5)],
  ])('is refused as the wrong type for %s', (_kind, schema) => {
    expect(HOSTILE_SIZE_VALUES.map((value) => outcome(schema, value))).toEqual([
      { codes: ['invalid_type'] },
      { codes: ['invalid_type'] },
      { codes: ['invalid_type'] },
    ])
  })
})

describe.each([
  ['the imported zod', zodModule.z],
  ['the required zod', requiredZod.z],
])('the size checks on normal values, checked by %s', (_copy, z) => {
  const set = z.set(z.string()).min(1).max(2)

  it.each([
    ['accepts a set with one item', new Set(['a']), { data: new Set(['a']) }],
    ['refuses an empty set as too small', new Set(), { codes: ['too_small'] }],
    ['refuses a set with three items as too big', new Set(['a', 'b', 'c']), { codes: ['too_big'] }],
  ])('%s', (_name, value, expected) => {
    expect(outcome(set, value)).toEqual(expected)
  })
})

describe.each([
  ['the imported zod', zodModule.z],
  ['the required zod', requiredZod.z],
])('the length checks on normal values, checked by %s', (_copy, z) => {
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

// The paths that the typed-answer branch of the union refuses.
function typedAnswerPaths(value: unknown) {
  try {
    const issue = CheckNonMcAnswerSchema.safeParse(value).error?.issues[0]
    if (issue?.code !== 'invalid_union') return { issue }
    return issue.errors[0]?.map((inner) => inner.path.join('.'))
  } catch (error) {
    return { thrown: String(error) }
  }
}

describe('a hostile length in the quiz input schemas', () => {
  it('refuses a typed answer only for its text, without a throw', () => {
    const ids = {
      questionId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
    }
    expect(CheckNonMcAnswerSchema.safeParse({ ...ids, responseText: 'lift' }).success).toBe(true)
    expect(typedAnswerPaths({ ...ids, responseText: { length: Object.create(null) } })).toEqual([
      'responseText',
    ])
  })

  it('refuses a diagram id without a throw', () => {
    const value = { length: [Object.create(null)] }
    expect(() => diagramIdSchema.safeParse(value)).not.toThrow()
    expect(diagramIdSchema.safeParse(value).success).toBe(false)
  })
})
