import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { normalizeAnswer } from './normalize-answer'

const NUM_RUNS = 2000

// Full Unicode strings: lone surrogates, control characters and all white space included.
const anyText = fc.string({ unit: 'binary', maxLength: 200 })

describe('normalizeAnswer properties', () => {
  it('returns a string for any input without throwing', () => {
    fc.assert(
      fc.property(anyText, (s) => {
        expect(typeof normalizeAnswer(s)).toBe('string')
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('is idempotent', () => {
    fc.assert(
      fc.property(anyText, (s) => {
        const once = normalizeAnswer(s)
        expect(normalizeAnswer(once)).toBe(once)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('leaves no edge space, no space run and none of the stripped punctuation', () => {
    fc.assert(
      fc.property(anyText, (s) => {
        const out = normalizeAnswer(s)
        expect(out).toBe(out.trim())
        expect(out).not.toMatch(/\s{2}/)
        expect(out).not.toMatch(/[-_.,;:!?"'()[\]]/)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
