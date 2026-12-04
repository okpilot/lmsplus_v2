import { describe, expect, it } from 'vitest'
import type { RosterRow } from '../queries'
import { reportHref } from './roster-cells'

const SITTING = '00000000-0000-4000-a000-0000000000a1'
const SESSION = '00000000-0000-4000-a000-0000000000b2'
const ENDED = '2026-12-03T10:00:00Z'

type Input = Pick<RosterRow, 'status' | 'sessionId' | 'endedAt'>
const row = (o: Partial<Input> = {}): Input => ({
  status: 'finished',
  sessionId: SESSION,
  endedAt: ENDED,
  ...o,
})

describe('reportHref', () => {
  it('links a finished, ended attempt to the sitting report URL', () => {
    expect(reportHref(row(), SITTING)).toBe(
      `/app/invigilation/${SITTING}/report?session=${SESSION}`,
    )
  })

  it('links a voided_attempt that has ended', () => {
    expect(reportHref(row({ status: 'voided_attempt' }), SITTING)).toBe(
      `/app/invigilation/${SITTING}/report?session=${SESSION}`,
    )
  })

  it.each(['running', 'absent', 'discarded', 'ready', 'no_code'] as const)(
    'has no link for a %s row',
    (status) => {
      expect(reportHref(row({ status } as Partial<Input>), SITTING)).toBeNull()
    },
  )

  it('has no link for an overdue finished attempt that has not ended', () => {
    expect(reportHref(row({ endedAt: null }), SITTING)).toBeNull()
  })

  it('has no link when the session id is null', () => {
    expect(reportHref(row({ sessionId: null }), SITTING)).toBeNull()
  })
})
