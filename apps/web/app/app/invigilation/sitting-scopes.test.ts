import { describe, expect, it } from 'vitest'
import { parseScope } from './sitting-scopes'

describe('parseScope', () => {
  it.each(['today', 'upcoming', 'past'])('passes %s through', (v) => {
    expect(parseScope(v)).toBe(v)
  })

  it.each([
    ['undefined', undefined],
    ['an array', ['past', 'today']],
    ['an empty string', ''],
    ['an upper-case value', 'TODAY'],
    ['an unknown value', 'cancelled'],
  ])('defaults to today for %s', (_name, v) => {
    expect(parseScope(v as never)).toBe('today')
  })
})
