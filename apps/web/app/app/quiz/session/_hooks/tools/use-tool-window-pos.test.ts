import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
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

function setViewport(w: number, h: number) {
  vi.stubGlobal('innerWidth', w)
  vi.stubGlobal('innerHeight', h)
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

function mountHarness(start: { x: number; y: number }) {
  const root = stubRoot()
  return renderHook(
    (p: { desktop: boolean }) => {
      const [pos, setPos] = useState(start)
      useToolWindowPos({ root, pos, desktop: p.desktop, onMove: setPos })
      return { pos, drag: setPos }
    },
    { initialProps: { desktop: true } },
  )
}

describe('useToolWindowPos restores the chosen position', () => {
  it('returns the window to its chosen position when the viewport grows back', () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 903)
    const { result } = mountHarness({ x: 100, y: 376 })
    setViewport(900, 460)
    expect(result.current.pos).toEqual({ x: 100, y: 0 })
    setViewport(900, 903)
    expect(result.current.pos).toEqual({ x: 100, y: 376 })
  })

  it('restores a dragged position, not the original one, when the viewport grows back', () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 903)
    const { result } = mountHarness({ x: 100, y: 376 })
    act(() => result.current.drag({ x: 150, y: 200 }))
    setViewport(900, 460)
    expect(result.current.pos.y).toBe(0)
    setViewport(900, 903)
    expect(result.current.pos).toEqual({ x: 150, y: 200 })
  })

  it('keeps a position dragged to the top edge when the viewport grows back', () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 903)
    const { result } = mountHarness({ x: 100, y: 376 })
    setViewport(900, 460)
    expect(result.current.pos.y).toBe(0)
    act(() => result.current.drag({ x: 100, y: 200 }))
    act(() => result.current.drag({ x: 100, y: 0 }))
    setViewport(900, 903)
    expect(result.current.pos).toEqual({ x: 100, y: 0 })
  })

  it('restores the chosen position after the screen toggles from desktop width and back', () => {
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('innerHeight', 903)
    const { result, rerender } = mountHarness({ x: 100, y: 376 })
    setViewport(900, 460)
    expect(result.current.pos.y).toBe(0)
    rerender({ desktop: false })
    rerender({ desktop: true })
    setViewport(900, 903)
    expect(result.current.pos).toEqual({ x: 100, y: 376 })
  })
})
