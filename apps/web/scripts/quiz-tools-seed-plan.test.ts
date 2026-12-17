import { describe, expect, it } from 'vitest'
import { savedSessionDrifted } from './quiz-tools-seed-plan'

describe('savedSessionDrifted', () => {
  const expected = ['a', 'b', 'c']

  it('reports no drift when the stored ids match the expected ids in order', () => {
    expect(savedSessionDrifted(['a', 'b', 'c'], expected)).toBe(false)
  })

  it('reports drift when one stored id differs', () => {
    expect(savedSessionDrifted(['a', 'x', 'c'], expected)).toBe(true)
  })

  it('reports drift when the same ids are stored in a different order', () => {
    expect(savedSessionDrifted(['c', 'b', 'a'], expected)).toBe(true)
  })

  it('reports drift when the stored list has a different length', () => {
    expect(savedSessionDrifted(['a', 'b'], expected)).toBe(true)
    expect(savedSessionDrifted(['a', 'b', 'c', 'd'], expected)).toBe(true)
  })

  it('reports drift when the stored value is not an array of strings', () => {
    expect(savedSessionDrifted(undefined, expected)).toBe(true)
    expect(savedSessionDrifted(null, expected)).toBe(true)
    expect(savedSessionDrifted('a,b,c', expected)).toBe(true)
    expect(savedSessionDrifted(['a', 'b', 3], expected)).toBe(true)
  })
})
