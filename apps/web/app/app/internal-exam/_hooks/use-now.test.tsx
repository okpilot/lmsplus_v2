import { act, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useNow } from './use-now'

function Probe() {
  const now = useNow()
  return <p data-testid="now">{now === null ? 'null' : String(now)}</p>
}

const T0 = Date.UTC(2026, 11, 16, 10, 0, 7, 500)

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('returns null on the server render', () => {
    expect(renderToString(<Probe />)).toContain('>null<')
  })

  it('returns the clock floored to a 10 s step after mount', () => {
    render(<Probe />)
    expect(screen.getByTestId('now')).toHaveTextContent(String(Math.floor(T0 / 10_000) * 10_000))
  })

  it('moves to the next step after 10 s without going ahead of the clock', () => {
    render(<Probe />)
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(screen.getByTestId('now')).toHaveTextContent(
      String(Math.floor((T0 + 10_000) / 10_000) * 10_000),
    )
  })

  it('refreshes when the tab becomes visible again', () => {
    render(<Probe />)
    vi.setSystemTime(T0 + 60_000)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(screen.getByTestId('now')).toHaveTextContent(
      String(Math.floor((T0 + 60_000) / 10_000) * 10_000),
    )
  })

  it('removes its timer and visibility listener on unmount', () => {
    const clearSpy = vi.spyOn(globalThis, 'clearInterval')
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const { unmount } = render(<Probe />)
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(removeSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })
})
