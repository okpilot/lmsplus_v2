import { describe, expect, it } from 'vitest'
import type { EntryStatus } from '@/app/app/admin/internal-exams/sittings/types'
import { startCounts } from './start-counts'

const rows = (...statuses: EntryStatus[]) => statuses.map((status) => ({ status }))

describe('startCounts', () => {
  it.each(['running', 'finished', 'voided_attempt', 'discarded'] as const)(
    'counts %s as started',
    (status) => {
      expect(startCounts(rows(status))).toEqual({ started: 1, notStarted: 0 })
    },
  )

  it.each(['no_code', 'voided', 'expired', 'waiting', 'ready'] as const)(
    'counts %s as not started',
    (status) => {
      expect(startCounts(rows(status))).toEqual({ started: 0, notStarted: 1 })
    },
  )

  it('counts absent as neither', () => {
    expect(startCounts(rows('absent'))).toEqual({ started: 0, notStarted: 0 })
  })

  it('counts a mixed roster', () => {
    expect(startCounts(rows('voided_attempt', 'no_code', 'expired', 'voided', 'ready'))).toEqual({
      started: 1,
      notStarted: 4,
    })
  })

  it('returns zeros for an empty roster', () => {
    expect(startCounts([])).toEqual({ started: 0, notStarted: 0 })
  })
})
