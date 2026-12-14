import { describe, expect, it } from 'vitest'
import { wrapTarget } from './focus-wrap'

function els(n: number): HTMLElement[] {
  return Array.from({ length: n }, () => document.createElement('button'))
}

describe('wrapTarget', () => {
  it('returns the first element when Tab leaves the last', () => {
    const list = els(3)
    expect(wrapTarget(list, list[2], false)).toBe(list[0])
  })

  it('returns the last element when Shift+Tab leaves the first', () => {
    const list = els(3)
    expect(wrapTarget(list, list[0], true)).toBe(list[2])
  })

  it('returns null for a middle element so the browser moves focus', () => {
    const list = els(3)
    expect(wrapTarget(list, list[1], false)).toBeNull()
    expect(wrapTarget(list, list[1], true)).toBeNull()
  })

  it('returns null for an empty list', () => {
    expect(wrapTarget([], null, false)).toBeNull()
    expect(wrapTarget([], document.createElement('div'), true)).toBeNull()
  })

  it('sends Shift+Tab to the last and Tab to the first when focus is outside the list', () => {
    const list = els(3)
    const root = document.createElement('div')
    expect(wrapTarget(list, root, true)).toBe(list[2])
    expect(wrapTarget(list, root, false)).toBe(list[0])
  })
})
