import { describe, expect, it } from 'vitest'
import * as notes from './notes'

type Row = {
  status: string
  sessionId: string | null
  timeLimitSeconds: number | null
  startedAtMs: number | null
  extraSeconds: number
}
type CanFn = (row: Row, s: string) => boolean
type DeadlineFn = (
  row: Pick<Row, 'timeLimitSeconds' | 'startedAtMs' | 'extraSeconds'>,
) => number | null
const can = (): CanFn => (notes as unknown as Record<string, CanFn>).canExtendAttempt as CanFn
const deadline = (): DeadlineFn =>
  (notes as unknown as Record<string, DeadlineFn>).extendDeadlineMs as DeadlineFn

const BASE: Row = {
  status: 'running',
  sessionId: 's-1',
  timeLimitSeconds: 3600,
  startedAtMs: 1_000_000,
  extraSeconds: 0,
}

describe('canExtendAttempt (AC 4)', () => {
  it('is exported', () => {
    expect(typeof can()).toBe('function')
  })

  it.each(['open', 'closed'])('is true for a timed running row on a %s sitting', (s) => {
    expect(can()(BASE, s)).toBe(true)
  })

  it('is true at 1500 extra (1500 + 300 = cap)', () => {
    expect(can()({ ...BASE, extraSeconds: 1500 }, 'open')).toBe(true)
  })

  it.each([1501, 1800])('is false at %s extra', (extraSeconds) => {
    expect(can()({ ...BASE, extraSeconds }, 'open')).toBe(false)
  })

  it.each(['finished', 'voided', 'voided_attempt', 'absent', 'admitted'])(
    'is false for status %s',
    (status) => {
      expect(can()({ ...BASE, status }, 'open')).toBe(false)
    },
  )

  it.each(['scheduled', 'cancelled'])('is false on a %s sitting', (s) => {
    expect(can()(BASE, s)).toBe(false)
  })

  it('is false without a time limit, a start time or a session', () => {
    expect(can()({ ...BASE, timeLimitSeconds: null }, 'open')).toBe(false)
    expect(can()({ ...BASE, startedAtMs: null }, 'open')).toBe(false)
    expect(can()({ ...BASE, sessionId: null }, 'open')).toBe(false)
  })
})

describe('extendDeadlineMs (AC 4)', () => {
  it('is startedAtMs + (limit + extra) * 1000', () => {
    expect(deadline()({ timeLimitSeconds: 3600, startedAtMs: 1_000_000, extraSeconds: 300 })).toBe(
      1_000_000 + 3900 * 1000,
    )
  })

  it('is null when the limit or the start is null', () => {
    expect(deadline()({ timeLimitSeconds: null, startedAtMs: 1, extraSeconds: 0 })).toBeNull()
    expect(deadline()({ timeLimitSeconds: 60, startedAtMs: null, extraSeconds: 0 })).toBeNull()
  })
})
