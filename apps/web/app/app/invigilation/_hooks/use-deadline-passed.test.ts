import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startServerClock } from '@/lib/server-clock.testkit'
import * as mod from './use-deadline-passed'

const use = (): ((d: number | null) => boolean) =>
  (mod as unknown as Record<string, (d: number | null) => boolean>).useDeadlinePassed as (
    d: number | null,
  ) => boolean

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
  await startServerClock()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useDeadlinePassed (AC 5)', () => {
  it('is exported', () => {
    expect(typeof use()).toBe('function')
  })

  it('is false before the deadline and flips to true at it, without a re-render trigger', () => {
    const deadline = Date.now() + 5000
    const { result } = renderHook(() => use()(deadline))
    expect(result.current).toBe(false)
    act(() => {
      vi.advanceTimersByTime(4999)
    })
    expect(result.current).toBe(false)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current).toBe(true)
  })

  it('is true at once for a deadline already reached', () => {
    const { result } = renderHook(() => use()(Date.now() - 1))
    expect(result.current).toBe(true)
  })

  it('is true for a null deadline', () => {
    const { result } = renderHook(() => use()(null))
    expect(result.current).toBe(true)
  })

  it('re-arms when the deadline moves later (an extension)', () => {
    const t0 = Date.now()
    const { result, rerender } = renderHook(({ d }) => use()(d), { initialProps: { d: t0 + 1000 } })
    rerender({ d: t0 + 10_000 })
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(result.current).toBe(false)
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(result.current).toBe(true)
  })

  it('goes back to false when a later deadline arrives after it passed, then true again at it', () => {
    const t0 = Date.now()
    const { result, rerender } = renderHook(({ d }) => use()(d), { initialProps: { d: t0 + 1000 } })
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(result.current).toBe(true)
    rerender({ d: t0 + 61_000 })
    expect(result.current).toBe(false)
    act(() => {
      vi.advanceTimersByTime(59_999)
    })
    expect(result.current).toBe(false)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current).toBe(true)
  })

  it('clears its timer on unmount', async () => {
    const deadline = Date.now() + 5000
    const { unmount } = renderHook(() => use()(deadline))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
