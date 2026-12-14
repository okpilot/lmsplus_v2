import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useIsDesktop } from './use-is-desktop'

type Listener = () => void

function stubMatchMedia(initial: boolean) {
  let matches = initial
  const listeners = new Set<Listener>()
  const mq = {
    get matches() {
      return matches
    },
    addEventListener: (_: string, l: Listener) => listeners.add(l),
    removeEventListener: (_: string, l: Listener) => listeners.delete(l),
  }
  const fn = vi.fn(() => mq)
  vi.stubGlobal('matchMedia', fn)
  Object.defineProperty(window, 'matchMedia', { value: fn, configurable: true })
  return {
    set(next: boolean) {
      matches = next
      for (const l of listeners) l()
    },
    listeners,
  }
}

describe('useIsDesktop', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(window, 'matchMedia')
  })

  it('returns true when the desktop query matches', () => {
    stubMatchMedia(true)
    expect(renderHook(() => useIsDesktop()).result.current).toBe(true)
  })

  it('returns false when the desktop query does not match', () => {
    stubMatchMedia(false)
    expect(renderHook(() => useIsDesktop()).result.current).toBe(false)
  })

  it('updates when the viewport crosses the breakpoint', () => {
    const mq = stubMatchMedia(true)
    const { result } = renderHook(() => useIsDesktop())
    act(() => mq.set(false))
    expect(result.current).toBe(false)
  })

  it('unsubscribes on unmount', () => {
    const mq = stubMatchMedia(true)
    const { unmount } = renderHook(() => useIsDesktop())
    expect(mq.listeners.size).toBe(1)
    unmount()
    expect(mq.listeners.size).toBe(0)
  })

  it('treats the viewport as desktop when matchMedia is unavailable', () => {
    Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true })
    expect(renderHook(() => useIsDesktop()).result.current).toBe(true)
  })
})
