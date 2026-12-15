import { describe, expect, it } from 'vitest'
import { pickActiveSection } from './active-section'

const sections = [
  { id: 'a', top: -400 },
  { id: 'b', top: 50 },
  { id: 'c', top: 600 },
]

describe('pickActiveSection', () => {
  it('picks the last section at or above the offset line', () => {
    expect(pickActiveSection({ sections, offset: 100, atBottom: false })).toBe('b')
  })

  it('counts a section 1px below the line as reached', () => {
    const list = [{ id: 'a', top: 101 }]
    expect(pickActiveSection({ sections: list, offset: 100, atBottom: false })).toBe('a')
  })

  it('picks the first section when none reached the line', () => {
    const list = [
      { id: 'a', top: 300 },
      { id: 'b', top: 700 },
    ]
    expect(pickActiveSection({ sections: list, offset: 100, atBottom: false })).toBe('a')
  })

  it('picks the last section at the page end', () => {
    expect(pickActiveSection({ sections, offset: 100, atBottom: true })).toBe('c')
  })

  it('returns undefined without sections', () => {
    expect(pickActiveSection({ sections: [], offset: 0, atBottom: false })).toBeUndefined()
  })
})
