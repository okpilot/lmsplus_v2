import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { normalizeAnswer } from './normalize-answer'

// Parity of normalizeAnswer with the real public.normalize_answer(text) on local Postgres (#1420).
// The SQL function has an unnamed text parameter, so PostgREST takes the text/plain body as the
// argument; supabase-js `.rpc` can only send a JSON object and cannot call it.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY

async function normalizeSql(input: string): Promise<string> {
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set')
  const res = await fetch(`${url}/rest/v1/rpc/normalize_answer`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'text/plain' },
    body: input,
  })
  if (!res.ok) throw new Error(`normalize_answer RPC ${res.status}: ${await res.text()}`)
  const out: unknown = await res.json()
  if (typeof out !== 'string') throw new Error('normalize_answer RPC: non-string result')
  return out
}

// #2165: white space in Postgres only (U+001C-U+001F, U+0085), in JavaScript only (U+FEFF).
const WHITESPACE_DIVERGENT = ['\u001c', '\u001d', '\u001e', '\u001f', '\u0085', '\ufeff']

const BMP_CASELESS = Array.from({ length: 0x10000 }, (_, c) => String.fromCharCode(c)).filter(
  (ch) => {
    const c = ch.charCodeAt(0)
    // U+0000 is not valid Postgres text; U+0001 is the segment separator below.
    return c > 1 && !(c >= 0xd800 && c <= 0xdfff) && ch.toLowerCase() === ch.toUpperCase()
  },
)

const SEGMENT_SEPARATOR = '\u0001'
const CHUNK = 2000

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

describe('normalize_answer SQL vs normalizeAnswer', () => {
  it('differs on exactly the pinned white-space characters among all caseless BMP characters', async () => {
    const differing: string[] = []
    await Promise.all(
      chunks(BMP_CASELESS, CHUNK).map(async (part) => {
        const input = part.map((ch) => `a${ch}b`).join(SEGMENT_SEPARATOR)
        const sql = (await normalizeSql(input)).split(SEGMENT_SEPARATOR)
        const ts = normalizeAnswer(input).split(SEGMENT_SEPARATOR)
        expect(sql).toHaveLength(part.length)
        expect(ts).toHaveLength(part.length)
        part.forEach((ch, i) => {
          if (sql[i] !== ts[i]) differing.push(ch)
        })
      }),
    )
    expect(differing.sort()).toEqual(WHITESPACE_DIVERGENT)
  })

  it('pins the output of each white-space difference on both sides (#2165)', async () => {
    const inputs = WHITESPACE_DIVERGENT.map((ch) => `a${ch}b`)
    const sql = await Promise.all(inputs.map(normalizeSql))
    expect(sql).toEqual(['a b', 'a b', 'a b', 'a b', 'a b', 'a\ufeffb'])
    expect(inputs.map(normalizeAnswer)).toEqual([
      'a\u001cb',
      'a\u001db',
      'a\u001eb',
      'a\u001fb',
      'a\u0085b',
      'a b',
    ])
  })
})

// Scripts answers use. `lower()` (ICU of Postgres) and `toLowerCase()` (ICU of Node) differ by
// Unicode version, so letters outside these ranges are not compared.
const RANGES = [
  [0x01, 0x7f], // ASCII
  [0x80, 0xff], // Latin-1
  [0x100, 0x17f], // Latin Extended-A
  [0x370, 0x3ff], // Greek
  [0x400, 0x4ff], // Cyrillic
  [0x2000, 0x206f], // General punctuation
] as const
const PUNCTUATION_AND_SPACE = [...'-_.,;:!?"\'()[] \t\n']
const parityUnit = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom(...PUNCTUATION_AND_SPACE) },
  ...RANGES.map(([min, max]) => ({
    weight: 1,
    arbitrary: fc.integer({ min, max }).map((c) => String.fromCharCode(c)),
  })),
)
const parityText = fc
  .string({ unit: parityUnit, maxLength: 60, size: 'max' })
  .filter((s) => !WHITESPACE_DIVERGENT.some((ch) => s.includes(ch)))

describe('normalize_answer SQL vs normalizeAnswer over the scripts answers use', () => {
  it('returns the same text for any answer text', async () => {
    await fc.assert(
      fc.property(fc.array(parityText, { minLength: 1, maxLength: 40 }), async (strings) => {
        const sql = await Promise.all(strings.map(normalizeSql))
        expect(sql).toEqual(strings.map(normalizeAnswer))
      }),
      { numRuns: 10 },
    )
  })
})
