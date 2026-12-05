import { describe, expect, it } from 'vitest'
import * as notes from './notes'

type Fn = (row: { status: string; sessionId: string | null }, s: string) => boolean
const fn = (): Fn => (notes as unknown as Record<string, Fn>).canEndAttempt as Fn

describe('canEndAttempt (AC 4)', () => {
  it('is exported', () => {
    expect(typeof fn()).toBe('function')
  })

  it.each(['open', 'closed'])('is true for a running row with a session on a %s sitting', (s) => {
    expect(fn()({ status: 'running', sessionId: 's-1' }, s)).toBe(true)
  })

  it.each(['admitted', 'finished', 'voided', 'voided_attempt', 'absent', 'not_started'])(
    'is false for status %s',
    (status) => {
      expect(typeof fn()).toBe('function')
      expect(fn()({ status, sessionId: 's-1' }, 'open')).toBe(false)
    },
  )

  it.each(['scheduled', 'cancelled'])('is false on a %s sitting', (s) => {
    expect(typeof fn()).toBe('function')
    expect(fn()({ status: 'running', sessionId: 's-1' }, s)).toBe(false)
  })

  it('is false without a session', () => {
    expect(typeof fn()).toBe('function')
    expect(fn()({ status: 'running', sessionId: null }, 'open')).toBe(false)
  })
})
