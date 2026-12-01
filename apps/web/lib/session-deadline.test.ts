import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  effectiveLimitSeconds,
  isSessionOverdue,
  SESSION_GRACE_SECONDS,
  sessionDeadlineMs,
} from './session-deadline'

afterEach(() => {
  vi.useRealTimers()
})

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
    vi.useFakeTimers()
    vi.setSystemTime(START_MS + 630_000)
    expect(isSessionOverdue(START_ISO, 600, 0)).toBe(false)
    vi.setSystemTime(START_MS + 630_001)
    expect(isSessionOverdue(START_ISO, 600, 0)).toBe(true)
  })

  it('is false for a limit of zero or less', () => {
    expect(isSessionOverdue(START_ISO, 0)).toBe(false)
    expect(isSessionOverdue(START_ISO, -60)).toBe(false)
  })

  it('is false for an unparseable start', () => {
    expect(isSessionOverdue('not-a-date', 600)).toBe(false)
  })

  it('extends the window by the extra', () => {
    vi.useFakeTimers()
    vi.setSystemTime(START_MS + 631_000)
    expect(isSessionOverdue(START_ISO, 600, 0)).toBe(true)
    expect(isSessionOverdue(START_ISO, 600, 600)).toBe(false)
    vi.setSystemTime(START_MS + 1_230_001)
    expect(isSessionOverdue(START_ISO, 600, 600)).toBe(true)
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
