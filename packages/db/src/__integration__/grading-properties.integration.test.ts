import { randomBytes } from 'node:crypto'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { psql } from './psql'

// Property tests over the SQL grading functions (real Postgres, postgres role via psql). Grading
// lives in SQL, so this is the integration tier. Generated cases go in as ONE jsonb array per
// property run. fast-check prints the seed and the counterexample of a failing run.

const SQL_RUNS = 25
const BATCH = { minLength: 1, maxLength: 40 } as const

/** jsonb literal safe for any generated text: dollar-quoted with a random tag. */
function jsonLiteral(data: unknown): string {
  const body = JSON.stringify(data)
  const tag = `p${randomBytes(8).toString('hex')}`
  if (body.includes(`$${tag}$`)) throw new Error('dollar-quote tag collision')
  return `$${tag}$${body}$${tag}$::jsonb`
}

/** Apply a SQL expression over `e` to each element of a generated array; one query. */
function mapElements(fn: string, items: unknown[], asText: boolean): unknown[] {
  const source = asText ? 'jsonb_array_elements_text' : 'jsonb_array_elements'
  const r = psql(
    `SELECT coalesce(jsonb_agg(${fn} ORDER BY o), '[]'::jsonb)
     FROM ${source}(${jsonLiteral(items)}) WITH ORDINALITY AS t(e, o);`,
  )
  if (r.err) throw new Error(r.err)
  const out: unknown = JSON.parse(r.out)
  if (!Array.isArray(out)) throw new Error('expected a json array')
  return out
}

const mapStrings = (fn: string, strings: string[]) => mapElements(fn, strings, true)
const mapJson = (fn: string, items: unknown[]) => mapElements(fn, items, false)

/** Mirror of apps/web/lib/grading/normalize-answer.ts; a copy because packages/db cannot import apps/web. */
function normalizeTs(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/[\][.,;:!?"'()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Text Postgres accepts: no NUL, no lone surrogates (grapheme units are well-formed).
const noNul = (s: string) => !s.includes('\u0000')
// Found by the property: U+0085 is white space in Postgres only, U+FEFF in JavaScript only (see the fixed examples).
const DIVERGENT = ['\u0085', '\ufeff']
const ALPHABET = [
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  ...' \t\n-_.,;:!?"\'()[]',
  ...'éèêàüöäçñ',
]
const alphabetText = fc.string({ unit: fc.constantFrom(...ALPHABET), maxLength: 60 })
const codePoint = fc
  .oneof(fc.integer({ min: 1, max: 0xd7ff }), fc.integer({ min: 0xe000, max: 0x10ffff }))
  .map((c) => String.fromCodePoint(c))
const TRICKY = [
  '\u00a0',
  '\u2003',
  '\u3000',
  '\u200b',
  '\u0130',
  '\u03a3',
  '\u1e9e',
  '\v',
  '\f',
  '\r',
  '\u2028',
  '\u180e',
]
const anyUnit = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...TRICKY) },
  { weight: 3, arbitrary: fc.constantFrom(...ALPHABET) },
  { weight: 1, arbitrary: codePoint },
)
const anyText = fc
  .string({ unit: anyUnit, maxLength: 60 })
  .filter((s) => noNul(s) && !DIVERGENT.some((c) => s.includes(c)))

describe('normalize_answer properties', () => {
  it('equals the TypeScript copy for strings of the shared alphabet', () => {
    fc.assert(
      fc.property(fc.array(alphabetText, BATCH), (strings) => {
        expect(mapStrings('public.normalize_answer(e)', strings)).toEqual(strings.map(normalizeTs))
      }),
      { numRuns: SQL_RUNS },
    )
  })

  it('is idempotent in SQL for any text', () => {
    fc.assert(
      fc.property(fc.array(anyText, BATCH), (strings) => {
        const once = mapStrings('public.normalize_answer(e)', strings)
        expect(mapStrings('public.normalize_answer(e)', once as string[])).toEqual(once)
      }),
      { numRuns: SQL_RUNS },
    )
  })

  it('equals the TypeScript copy for any text outside the two known white-space differences', () => {
    fc.assert(
      fc.property(fc.array(anyText, BATCH), (strings) => {
        expect(mapStrings('public.normalize_answer(e)', strings)).toEqual(strings.map(normalizeTs))
      }),
      { numRuns: SQL_RUNS },
    )
  })

  it('differs from the TypeScript copy on U+0085 and U+FEFF (fixed examples of the found defect)', () => {
    const inputs = DIVERGENT.map((c) => `a${c}b`)
    expect(mapStrings('public.normalize_answer(e)', inputs)).toEqual(['a b', 'a\ufeffb'])
    expect(inputs.map(normalizeTs)).toEqual(['a\u0085b', 'a b'])
  })
})

// Pair generator: a phrase and a copy with up to two single-character edits (the fuzzy path),
// plus occasional 300-character words (the 255-character guard).
const word = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz019'),
  minLength: 1,
  maxLength: 9,
})
const phrase = fc.array(word, { minLength: 1, maxLength: 5 }).map((w) => w.join(' '))
const longPhrase = fc.string({ unit: fc.constantFrom(...'abcde'), minLength: 256, maxLength: 300 })
const edit = fc.tuple(
  fc.nat(60),
  fc.constantFrom('swap', 'del', 'ins', 'sub'),
  fc.constantFrom(...'xyz9'),
)
function applyEdit(s: string, [pos, kind, ch]: readonly [number, string, string]): string {
  const i = s.length === 0 ? 0 : pos % s.length
  if (kind === 'del') return s.slice(0, i) + s.slice(i + 1)
  if (kind === 'ins') return s.slice(0, i) + ch + s.slice(i)
  if (kind === 'sub') return s.slice(0, i) + ch + s.slice(i + 1)
  return s.slice(0, i) + (s[i + 1] ?? '') + (s[i] ?? '') + s.slice(i + 2)
}
const pair = fc
  .tuple(fc.oneof(phrase, longPhrase), fc.array(edit, { maxLength: 2 }))
  .map(([a, edits]) => ({ a, b: edits.reduce(applyEdit, a) }))
const rawPair = fc.record({ a: anyText, b: anyText })

describe('answer_matches properties', () => {
  it('matches a canonical answer against itself exactly when it normalises to non-empty text', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(anyText, alphabetText), BATCH), (strings) => {
        const rows = mapStrings(
          `jsonb_build_array(public.answer_matches(e, e), public.normalize_answer(e) <> '', public.answer_matches(e, public.normalize_answer(e)))`,
          strings,
        )
        for (const row of rows) {
          const [self, nonEmpty, withNormalised] = row as [unknown, unknown, unknown]
          expect(self).toBe(nonEmpty)
          expect(withNormalised).toBe(nonEmpty)
        }
      }),
      { numRuns: SQL_RUNS },
    )
  })

  it('returns true or false, never NULL, and never throws, for edited and arbitrary pairs', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(pair, rawPair), BATCH), (pairs) => {
        const out = mapJson("public.answer_matches(e->>'a', e->>'b')", pairs)
        expect(out).toHaveLength(pairs.length)
        expect(out.every((v) => v === true || v === false)).toBe(true)
      }),
      { numRuns: SQL_RUNS },
    )
  })

  it('never fuzzy-matches a pair whose words differ in a digit', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.nat(9999), fc.nat(9999)), BATCH), (nums) => {
        const pairs = nums
          .filter(([x, y]) => x !== y)
          .map(([x, y]) => ({ a: `qnh ${x}`, b: `qnh ${y}` }))
        fc.pre(pairs.length > 0)
        const out = mapJson("public.answer_matches(e->>'a', e->>'b')", pairs)
        expect(out.every((v) => v === false)).toBe(true)
      }),
      { numRuns: SQL_RUNS },
    )
  })
})

const QUESTION_TYPES = [
  'multiple_choice',
  'short_answer',
  'dialog_fill',
  'ordering',
  'diagram_label',
] as const
const text = fc.string({ maxLength: 10 })
const validAnswer = fc.oneof(
  fc.record({
    t: fc.constant('multiple_choice'),
    a: fc.record({ selected_option_id: fc.constantFrom('a', 'b', 'c', 'd') }),
  }),
  fc.record({ t: fc.constant('short_answer'), a: fc.record({ response_text: text }) }),
  fc.record({
    t: fc.constant('dialog_fill'),
    a: fc.record({
      blanks: fc.array(
        fc.record({ blank_index: fc.integer({ min: 0, max: 9999 }), response_text: text }),
        { maxLength: 5 },
      ),
    }),
  }),
  fc.record({
    t: fc.constant('ordering'),
    a: fc.record({ order: fc.array(text, { maxLength: 6 }) }),
  }),
  fc.record({
    t: fc.constant('diagram_label'),
    a: fc.record({
      mapping: fc.array(fc.record({ zone_id: text, label_id: text }), { maxLength: 5 }),
    }),
  }),
)
const anyAnswerCase = fc.record({
  t: fc.oneof(fc.constantFrom(...QUESTION_TYPES), text.filter(noNul)),
  a: fc.jsonValue().filter((v) => !JSON.stringify(v).includes('\\u0000')),
})

describe('_validate_progress_answer properties', () => {
  it('returns true or false, never NULL, and never throws, for arbitrary JSON and any question type', () => {
    fc.assert(
      fc.property(fc.array(anyAnswerCase, BATCH), (cases) => {
        const out = mapJson("public._validate_progress_answer(e->'a', e->>'t')", cases)
        expect(out).toHaveLength(cases.length)
        expect(out.every((v) => v === true || v === false)).toBe(true)
      }),
      { numRuns: SQL_RUNS },
    )
  })

  it('accepts every answer of the documented shape for its question type', () => {
    fc.assert(
      fc.property(fc.array(validAnswer, BATCH), (cases) => {
        const out = mapJson("public._validate_progress_answer(e->'a', e->>'t')", cases)
        expect(out.every((v) => v === true)).toBe(true)
      }),
      { numRuns: SQL_RUNS },
    )
  })

  it('rejects the documented shape of one type when checked against another type', () => {
    fc.assert(
      fc.property(fc.array(validAnswer, BATCH), (cases) => {
        const other = (t: string) =>
          QUESTION_TYPES[(QUESTION_TYPES.indexOf(t as (typeof QUESTION_TYPES)[number]) + 1) % 5]
        const swapped = cases.map((c) => ({ ...c, t: other(c.t) }))
        const out = mapJson("public._validate_progress_answer(e->'a', e->>'t')", swapped)
        expect(out.every((v) => v === false)).toBe(true)
      }),
      { numRuns: SQL_RUNS },
    )
  })

  it('rejects SQL NULL and a NULL question type', () => {
    const r = psql(
      `SELECT public._validate_progress_answer(NULL, 'short_answer'), public._validate_progress_answer('{"response_text":"x"}'::jsonb, NULL);`,
    )
    expect(r.err).toBe('')
    expect(r.out).toBe('f|f')
  })
})
