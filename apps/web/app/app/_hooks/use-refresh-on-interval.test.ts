import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRefresh, transition } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  transition: { isPending: false },
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))
vi.mock('react', async (orig) => {
  const actual = await orig<typeof import('react')>()
  return {
    ...actual,
    useTransition: () => [transition.isPending, (cb: () => void) => cb()] as const,
  }
})

import { useRefreshOnInterval } from './use-refresh-on-interval'

const MS = 10_000

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
}

beforeEach(() => {
  vi.useFakeTimers()
  mockRefresh.mockReset()
  transition.isPending = false
  setHidden(false)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useRefreshOnInterval', () => {
  it('refreshes the router once after the interval', () => {
    renderHook(() => useRefreshOnInterval(MS))
    expect(mockRefresh).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('skips a tick while the document is hidden and refreshes on the next visible tick', () => {
    renderHook(() => useRefreshOnInterval(MS))
    setHidden(true)
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).not.toHaveBeenCalled()
    setHidden(false)
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('refreshes again on a tick after a completed refresh', () => {
    const { rerender } = renderHook(() => useRefreshOnInterval(MS))
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    transition.isPending = true
    rerender()
    transition.isPending = false
    rerender()
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(2)
  })

  it('skips ticks while a refresh is in flight and resumes once it settles', () => {
    const { rerender } = renderHook(() => useRefreshOnInterval(MS))
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    transition.isPending = true
    rerender()
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    transition.isPending = false
    rerender()
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(2)
  })

  it('does not refresh while a transition is pending from mount', () => {
    transition.isPending = true
    const { rerender } = renderHook(() => useRefreshOnInterval(MS))
    act(() => {
      vi.advanceTimersByTime(MS * 2)
    })
    expect(mockRefresh).not.toHaveBeenCalled()
    transition.isPending = false
    rerender()
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('does not refresh when disabled, starts when enabled, stops when disabled again', () => {
    const { rerender } = renderHook(({ on }) => useRefreshOnInterval(MS, on), {
      initialProps: { on: false },
    })
    act(() => {
      vi.advanceTimersByTime(MS * 2)
    })
    expect(mockRefresh).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    rerender({ on: true })
    act(() => {
      vi.advanceTimersByTime(MS)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    rerender({ on: false })
    expect(vi.getTimerCount()).toBe(0)
    act(() => {
      vi.advanceTimersByTime(MS * 2)
    })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('clears the interval on unmount', () => {
    const { unmount } = renderHook(() => useRefreshOnInterval(MS))
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
