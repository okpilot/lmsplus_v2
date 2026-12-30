import { describe, expect, it } from 'vitest'
import { parseStartedAt } from './parse-started-at'

describe('the start of a quiz as the server stored it', () => {
  it('is read as a time in ms', () => {
    expect(parseStartedAt('2026-10-01T12:00:00.000Z')).toBe(1_790_856_000_000)
  })

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a date', 'not-a-real-date'],
  ])('is unknown, not the time of the device, when it is %s', (_name, value) => {
    expect(parseStartedAt(value)).toBeNull()
  })
})
