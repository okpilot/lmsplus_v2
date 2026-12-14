import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useToolWindowPos } from './use-tool-window-pos'

function stubRoot() {
  const el = document.createElement('div')
  el.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 320, bottom: 480, x: 0, y: 0, width: 320, height: 480 }) as DOMRect
  return { current: el }
}

afterEach(() => vi.unstubAllGlobals())

describe('useToolWindowPos stored position', () => {
  it('pulls a stored position back so the window bottom stays in the viewport', () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 700)
    const onMove = vi.fn()
    renderHook(() =>
      useToolWindowPos({ root: stubRoot(), pos: { x: 100, y: 600 }, desktop: true, onMove }),
    )
    expect(onMove).toHaveBeenCalledWith({ x: 100, y: 220 })
  })

  it('clamps a stored position beyond the right edge so the title bar stays in the viewport', () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 700)
    const onMove = vi.fn()
    renderHook(() =>
      useToolWindowPos({ root: stubRoot(), pos: { x: 1700, y: 100 }, desktop: true, onMove }),
    )
    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onMove).toHaveBeenCalledWith({ x: 836, y: 100 })
  })

  it('leaves a stored position that is already inside the viewport alone', () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 700)
    const onMove = vi.fn()
    renderHook(() =>
      useToolWindowPos({ root: stubRoot(), pos: { x: 200, y: 100 }, desktop: true, onMove }),
    )
    expect(onMove.mock.calls).toEqual([])
  })

  it('clamps the stored position once the screen becomes desktop width', () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 700)
    const onMove = vi.fn()
    const root = stubRoot()
    const { rerender } = renderHook(
      (p: { desktop: boolean }) =>
        useToolWindowPos({ root, pos: { x: 1700, y: 100 }, desktop: p.desktop, onMove }),
      { initialProps: { desktop: false } },
    )
    expect(onMove.mock.calls).toEqual([])
    rerender({ desktop: true })
    expect(onMove).toHaveBeenCalledWith({ x: 836, y: 100 })
  })
})
