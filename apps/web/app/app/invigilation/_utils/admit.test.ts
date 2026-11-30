import { describe, expect, it } from 'vitest'
import type { SittingView } from '../[sittingId]/load-sitting-view'
import type { RosterRow } from '../queries'
import { actionsColumn, admitContext, admitLabel, admittedText, canAdmit } from './admit'

type Gate = Pick<RosterRow, 'admittedAt' | 'status'>
const gate = (over: Partial<Gate> = {}): Gate => ({
  admittedAt: null,
  status: 'ready',
  ...over,
})

describe('canAdmit', () => {
  it('is true only for an open sitting, unadmitted row, no attempt', () => {
    expect(canAdmit(gate(), 'open')).toBe(true)
  })

  it.each(['no_code', 'ready', 'expired', 'voided', 'voided_attempt', 'discarded'] as const)(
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

  it.each(['running', 'finished', 'absent'] as const)('is false for status %s', (status) => {
    expect(canAdmit(gate({ status }), 'open')).toBe(false)
  })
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

describe('admitContext', () => {
  const view = (over: object) =>
    ({
      degraded: false,
      sitting: { id: 's1', status: 'open', mode: 'remote' },
      ...over,
    }) as unknown as SittingView

  it('is null when degraded', () => {
    expect(admitContext(view({ degraded: true }))).toBeNull()
  })

  it('is null without a sitting', () => {
    expect(admitContext(view({ sitting: null }))).toBeNull()
  })

  it('returns status and mode otherwise', () => {
    expect(admitContext(view({}))).toEqual({ status: 'open', mode: 'remote' })
  })
})

describe('actionsColumn (A36)', () => {
  const ctx = (status: 'scheduled' | 'open' | 'closed') => ({ status, mode: 'remote' }) as const

  it.each(['open', 'closed'] as const)('is true for a %s sitting', (status) => {
    expect(actionsColumn(ctx(status))).toBe(true)
  })

  it('is false for a scheduled sitting', () => {
    expect(actionsColumn(ctx('scheduled'))).toBe(false)
  })

  it('is false for a cancelled sitting', () => {
    expect(actionsColumn({ status: 'cancelled', mode: 'remote' } as never)).toBe(false)
  })

  it('is false without an admit context', () => {
    expect(actionsColumn(null)).toBe(false)
  })
})
