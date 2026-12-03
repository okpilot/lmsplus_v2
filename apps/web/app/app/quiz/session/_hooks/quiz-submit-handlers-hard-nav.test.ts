import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as handlers from './quiz-submit-handlers'

const assign = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  assign.mockReset()
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign },
  })
})
afterEach(() => vi.useRealTimers())

function arm(
  timer: { current: ReturnType<typeof setTimeout> | null },
  url: string,
  shouldAssign?: () => boolean,
) {
  const fn = (handlers as Record<string, unknown>).armHardNavFallback as (
    t: typeof timer,
    u: string,
    s?: () => boolean,
  ) => void
  fn(timer, url, shouldAssign)
}

describe('armHardNavFallback', () => {
  it('assigns the url after NAV_FALLBACK_MS', () => {
    arm({ current: null }, '/x')
    vi.advanceTimersByTime(handlers.NAV_FALLBACK_MS - 1)
    expect(assign).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(assign).toHaveBeenCalledWith('/x')
  })

  it('skips the assign when shouldAssign returns false', () => {
    arm({ current: null }, '/x', () => false)
    vi.advanceTimersByTime(handlers.NAV_FALLBACK_MS + 1)
    expect(assign).not.toHaveBeenCalled()
  })

  it('clears a previously armed timer before arming', () => {
    const timer: { current: ReturnType<typeof setTimeout> | null } = { current: null }
    arm(timer, '/first')
    arm(timer, '/second')
    vi.advanceTimersByTime(handlers.NAV_FALLBACK_MS + 1)
    expect(assign).toHaveBeenCalledTimes(1)
    expect(assign).toHaveBeenCalledWith('/second')
  })
})
