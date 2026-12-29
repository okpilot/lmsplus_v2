import { describe, expect, it } from 'vitest'
import { movedParts } from './still'

const tab = { key: 'tab "Codes" 1', left: 100, top: 50 }

describe('movedParts', () => {
  it('reports a part that moved 3 pixels, in each direction', () => {
    expect(movedParts([tab], [{ ...tab, left: 103 }])).toEqual([
      'tab "Codes" 1: 3.0 px right, 0.0 px down',
    ])
    expect(movedParts([tab], [{ ...tab, top: 47 }])).toEqual([
      'tab "Codes" 1: 0.0 px right, -3.0 px down',
    ])
    expect(movedParts([tab], [{ ...tab, left: 97 }])).toEqual([
      'tab "Codes" 1: -3.0 px right, 0.0 px down',
    ])
    expect(movedParts([tab], [{ ...tab, top: 53 }])).toEqual([
      'tab "Codes" 1: 0.0 px right, 3.0 px down',
    ])
  })

  it('allows a move of 2 pixels', () => {
    expect(movedParts([tab], [{ ...tab, left: 102, top: 48 }])).toEqual([])
  })

  it('does not report a part that goes away or a part that is new', () => {
    expect(movedParts([tab], [{ ...tab, key: 'tab "Attempts" 1', left: 300 }])).toEqual([])
  })
})
