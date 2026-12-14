import { renderHook } from '@testing-library/react'
import type { PointerEvent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTitleBarDrag } from './use-title-bar-drag'

let frames: Map<number, FrameRequestCallback>
let next: number
const flush = () => {
  const run = [...frames.values()]
  frames.clear()
  for (const f of run) f(0)
}

beforeEach(() => {
  frames = new Map()
  next = 1
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(next, cb)
    return next++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})
afterEach(() => vi.unstubAllGlobals())

function setup(pos: { x: number; y: number } | undefined = { x: 100, y: 100 }) {
  const root = document.createElement('div')
  root.getBoundingClientRect = () => ({ left: 100, top: 100, width: 300, height: 400 }) as DOMRect
  const onMove = vi.fn()
  const { result } = renderHook(() =>
    useTitleBarDrag({ root: { current: root }, pos, desktop: true, onMove }),
  )
  const bar = document.createElement('div')
  bar.setPointerCapture = vi.fn()
  const ev = (x: number, y: number, over: object = {}) =>
    ({
      button: 0,
      pointerId: 1,
      clientX: x,
      clientY: y,
      target: bar,
      currentTarget: bar,
      ...over,
    }) as unknown as PointerEvent<HTMLElement>
  return { root, onMove, h: result.current, ev }
}

describe('title-bar drag', () => {
  it('moves the window by transform without committing a position during the drag', () => {
    const { root, onMove, h, ev } = setup()
    h.onPointerDown(ev(110, 110))
    h.onPointerMove(ev(150, 130))
    h.onPointerMove(ev(160, 140))
    flush()
    expect(onMove).toHaveBeenCalledTimes(0)
    expect(root.style.transform).toContain('50px')
    expect(root.style.transform).toContain('30px')
  })

  it('commits the final clamped position once on pointer up', () => {
    const { onMove, h, ev } = setup()
    h.onPointerDown(ev(110, 110))
    h.onPointerMove(ev(150, 150))
    h.onPointerMove(ev(-500, 5000))
    flush()
    h.onPointerUp()
    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onMove).toHaveBeenCalledWith({ x: -236, y: 368 })
  })

  it('commits nothing and clears the transform when the pointer is cancelled', () => {
    const { root, onMove, h, ev } = setup()
    h.onPointerDown(ev(110, 110))
    h.onPointerMove(ev(200, 200))
    flush()
    expect(root.style.transform).not.toBe('')
    h.onPointerCancel()
    expect(onMove).toHaveBeenCalledTimes(0)
    expect(root.style.transform).toBe('')
  })

  it('commits exactly once when lostpointercapture follows pointer up', () => {
    const { onMove, h, ev } = setup()
    h.onPointerDown(ev(110, 110))
    h.onPointerMove(ev(200, 200))
    flush()
    h.onPointerUp()
    h.onLostPointerCapture()
    expect(onMove).toHaveBeenCalledTimes(1)
  })

  it('starts the drag from the measured rectangle when the window has no stored position', () => {
    const { onMove, h, ev } = setup(undefined)
    h.onPointerDown(ev(110, 110))
    h.onPointerMove(ev(120, 130))
    h.onPointerMove(ev(130, 150))
    flush()
    h.onPointerUp()
    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onMove).toHaveBeenCalledWith({ x: 120, y: 140 })
  })
})
