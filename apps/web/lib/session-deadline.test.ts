import { describe, expect, it } from 'vitest'
import {
  effectiveLimitSeconds,
  isSessionOverdue,
  SESSION_GRACE_SECONDS,
  sessionDeadlineMs,
} from './session-deadline'

const START_ISO = '2026-10-01T10:00:00.000Z'
const START_MS = Date.parse(START_ISO)

describe('sessionDeadlineMs', () => {
  it('mirrors the SQL grace of 30 seconds', () => {
    expect(SESSION_GRACE_SECONDS).toBe(30)
  })

  it('is start + (limit + 30) s with no extra', () => {
    expect(sessionDeadlineMs(START_ISO, 600, 0)).toBe(START_MS + 630_000)
  })

  it('treats an omitted extra as 0', () => {
    expect(sessionDeadlineMs(START_ISO, 600)).toBe(START_MS + 630_000)
  })

  it('is start + (limit + extra + 30) s with an extra', () => {
    expect(sessionDeadlineMs(START_ISO, 600, 300)).toBe(START_MS + 930_000)
  })

  it('accepts a numeric start', () => {
    expect(sessionDeadlineMs(START_MS, 600, 300)).toBe(START_MS + 930_000)
  })

  it('returns null for an unparseable start', () => {
    expect(sessionDeadlineMs('not-a-date', 600, 0)).toBeNull()
    expect(sessionDeadlineMs(Number.NaN, 600, 0)).toBeNull()
  })

  it('returns null for a null limit', () => {
    expect(sessionDeadlineMs(START_ISO, null, 0)).toBeNull()
  })
})

describe('isSessionOverdue', () => {
  it('is false exactly at the deadline and true 1 ms later', () => {
    const times = { startedAt: START_ISO, limit: 600, extra: 0 }
    expect(isSessionOverdue(times, START_MS + 630_000)).toBe(false)
    expect(isSessionOverdue(times, START_MS + 630_001)).toBe(true)
  })

  it('is false for a limit of zero or less', () => {
    const now = START_MS + 86_400_000
    expect(isSessionOverdue({ startedAt: START_ISO, limit: 0 }, now)).toBe(false)
    expect(isSessionOverdue({ startedAt: START_ISO, limit: -60 }, now)).toBe(false)
  })

  it('is false for an unparseable start', () => {
    const now = START_MS + 86_400_000
    expect(isSessionOverdue({ startedAt: 'not-a-date', limit: 600 }, now)).toBe(false)
  })

  it('extends the window by the extra', () => {
    const times = { startedAt: START_ISO, limit: 600 }
    expect(isSessionOverdue({ ...times, extra: 0 }, START_MS + 631_000)).toBe(true)
    expect(isSessionOverdue({ ...times, extra: 600 }, START_MS + 631_000)).toBe(false)
    expect(isSessionOverdue({ ...times, extra: 600 }, START_MS + 1_230_001)).toBe(true)
  })
})

describe('effectiveLimitSeconds', () => {
  it('is limit + extra with no grace', () => {
    expect(effectiveLimitSeconds(600, 300)).toBe(900)
  })

  it('treats an omitted extra as 0', () => {
    expect(effectiveLimitSeconds(600)).toBe(600)
  })
})
