import { describe, expect, it } from 'vitest'
import { canStart, sittingHint, sittingWhen } from './sitting-captions'

describe('sittingHint', () => {
  it('tells an admitted student of an open sitting it works while open', () => {
    expect(sittingHint('open', true)).toBe('Works while the sitting is open.')
  })

  it('tells an unadmitted student of an open sitting to wait for admission', () => {
    expect(sittingHint('open', false)).toBe(
      'Waiting for your invigilator to admit you. This page updates by itself.',
    )
  })

  it.each([true, false])(
    'tells a scheduled sitting (admitted=%s) it opens on start, without reload',
    (admitted) => {
      const hint = sittingHint('scheduled', admitted)
      expect(hint).toBe('Opens when your invigilator starts the sitting.')
      expect(hint).not.toContain('reload')
    },
  )

  // Unreachable from the student RPC, so they take the fallback instead of naming a state.
  it.each(['cancelled', 'closed'] as const)('claims nothing about a %s sitting', (status) => {
    expect(sittingHint(status, true)).toBe('Ask your invigilator about this sitting.')
    expect(sittingHint(status, false)).toBe('Ask your invigilator about this sitting.')
  })

  it('claims nothing about an unknown status', () => {
    const hint = sittingHint(null, true)
    expect(hint).not.toContain('cancelled')
    expect(hint).not.toContain('ended')
    expect(hint).toContain('Ask your invigilator')
  })
})

describe('canStart', () => {
  it('allows only an open sitting the student is admitted to', () => {
    expect(canStart('open', true)).toBe(true)
  })

  it('refuses an open sitting the student is not admitted to', () => {
    expect(canStart('open', false)).toBe(false)
  })

  it.each([true, false])('refuses scheduled, closed and cancelled (admitted=%s)', (admitted) => {
    expect(canStart('scheduled', admitted)).toBe(false)
    expect(canStart('closed', admitted)).toBe(false)
    expect(canStart('cancelled', admitted)).toBe(false)
  })

  it.each([true, false])('refuses an unknown status (admitted=%s)', (admitted) => {
    expect(canStart(null, admitted)).toBe(false)
    expect(canStart(undefined, admitted)).toBe(false)
  })
})

describe('sittingWhen', () => {
  it('formats a parseable date', () => {
    expect(sittingWhen('2026-05-01T09:00:00.000Z')).toContain('2026')
  })

  it('returns null rather than the words Invalid Date', () => {
    expect(sittingWhen('not a date')).toBeNull()
  })
})
