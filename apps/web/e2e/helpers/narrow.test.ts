import { describe, expect, it } from 'vitest'
import { embedOne, must } from './narrow'

describe('must', () => {
  it('returns a present value unchanged', () => {
    expect(must('a', 'x')).toBe('a')
  })

  it('keeps falsy values that are not null or undefined', () => {
    expect(must(0, 'x')).toBe(0)
    expect(must('', 'x')).toBe('')
    expect(must(false, 'x')).toBe(false)
  })

  it('throws with the label on undefined', () => {
    expect(() => must(undefined, 'row 1')).toThrow('row 1: expected a value')
  })

  it('throws with the label on null', () => {
    expect(() => must(null, 'row 2')).toThrow('row 2: expected a value')
  })
})

describe('embedOne', () => {
  it('returns an object embed unchanged', () => {
    expect(embedOne({ a: 1 })).toEqual({ a: 1 })
  })

  it('returns the first element of an array embed', () => {
    expect(embedOne([{ a: 1 }, { a: 2 }])).toEqual({ a: 1 })
  })

  it('returns null for an empty array, null and undefined', () => {
    expect(embedOne([])).toBeNull()
    expect(embedOne(null)).toBeNull()
    expect(embedOne(undefined)).toBeNull()
  })
})
