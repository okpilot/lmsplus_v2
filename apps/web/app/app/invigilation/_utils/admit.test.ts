import { describe, expect, it } from 'vitest'
import type { RosterRow } from '../queries'
import { admitLabel, admittedText, canAdmit } from './admit'

type Gate = Pick<RosterRow, 'admittedAt' | 'sessionId' | 'status'>
const gate = (over: Partial<Gate> = {}): Gate => ({
  admittedAt: null,
  sessionId: null,
  status: 'ready',
  ...over,
})

describe('canAdmit', () => {
  it('is true only for an open sitting, unadmitted row, no session', () => {
    expect(canAdmit(gate(), 'open')).toBe(true)
  })

  it.each(['no_code', 'waiting', 'ready', 'expired', 'voided'] as const)(
    'is true for an unadmitted %s row when open',
    (status) => {
      expect(canAdmit(gate({ status }), 'open')).toBe(true)
    },
  )

  it.each(['scheduled', 'closed'] as const)('is false for a %s sitting', (s) => {
    expect(canAdmit(gate(), s)).toBe(false)
  })

  it('is false once admitted', () => {
    expect(canAdmit(gate({ admittedAt: '2026-11-20T09:30:00Z' }), 'open')).toBe(false)
  })

  it.each(['running', 'finished', 'voided_attempt', 'discarded'] as const)(
    'is false for a row with a session in status %s',
    (status) => {
      expect(canAdmit(gate({ status, sessionId: 's-1' }), 'open')).toBe(false)
    },
  )
})

describe('admitLabel', () => {
  it('names the ID check for in-person', () => {
    expect(admitLabel('in_person')).toBe('ID checked — admit')
  })
  it('names the ID and room check for remote', () => {
    expect(admitLabel('remote')).toBe('ID and room checked — admit')
  })
})

describe('admittedText', () => {
  it('formats admittedAt as UTC HH:MM:SS', () => {
    expect(admittedText({ admittedAt: '2026-11-20T09:41:07Z' })).toBe('09:41:07')
  })
})
