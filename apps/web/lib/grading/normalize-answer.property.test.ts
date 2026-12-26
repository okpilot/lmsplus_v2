import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { normalizeAnswer } from './normalize-answer'

const NUM_RUNS = 2000
const MAX_LENGTH = 200

// Full Unicode strings: lone surrogates, control characters and all white space included.
// `size: 'max'` spreads lengths up to MAX_LENGTH; the default size keeps them short.
const anyText = fc.string({ unit: 'binary', maxLength: MAX_LENGTH, size: 'max' })

// Every character the normaliser strips or rewrites, drawn as often as any other single character.
const STRIPPED = ['-', '_', '.', ',', ';', ':', '!', '?', '"', "'", '(', ')', '[', ']'] as const
const punctuatedUnit = fc.oneof(
  fc.constantFrom(...STRIPPED, ' ', '\t'),
  fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }),
)
const punctuatedText = fc.string({ unit: punctuatedUnit, maxLength: MAX_LENGTH, size: 'max' })

describe('normalizeAnswer properties', () => {
  it('returns a string for any input without throwing', async () => {
    await fc.assert(
      fc.property(anyText, (s) => {
        expect(typeof normalizeAnswer(s)).toBe('string')
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('is idempotent', async () => {
    await fc.assert(
      fc.property(fc.oneof(anyText, punctuatedText), (s) => {
        const once = normalizeAnswer(s)
        expect(normalizeAnswer(once)).toBe(once)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('leaves no edge space, no space run and none of the stripped punctuation', async () => {
    await fc.assert(
      fc.property(fc.oneof(anyText, punctuatedText), (s) => {
        const out = normalizeAnswer(s)
        expect(out).toBe(out.trim())
        expect(out).not.toMatch(/\s{2}/)
        expect(out).not.toMatch(/[-_.,;:!?"'()[\]]/)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
