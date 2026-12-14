import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_VIEW } from '@/lib/quiz-tools/figure-view'
import { useFigureView } from './use-figure-view'

let frames: FrameRequestCallback[]
const flush = () =>
  act(() => {
    const run = frames
    frames = []
    for (const f of run) f(0)
  })

beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb(
          [{ contentRect: { width: 800, height: 600 } } as ResizeObserverEntry],
          this as never,
        )
      }
      disconnect() {}
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const stage = document.createElement('div')
  let renders = 0
  const hook = renderHook(() => {
    renders++
    return useFigureView({ stageRef: { current: stage } })
  })
  return { hook, renders: () => renders }
}

describe('figure view hook', () => {
  it('starts at 100% unpanned', () => {
    const { hook } = setup()
    expect(hook.result.current.view).toEqual(INITIAL_VIEW)
  })

  it('zooms in and out by 1.25 and fits back to 100%', () => {
    const { hook } = setup()
    act(() => hook.result.current.zoomIn())
    expect(hook.result.current.view.z).toBeCloseTo(1.25, 5)
    act(() => hook.result.current.zoomOut())
    expect(hook.result.current.view.z).toBe(1)
    act(() => hook.result.current.zoomIn())
    act(() => hook.result.current.zoomIn())
    act(() => hook.result.current.fit())
    expect(hook.result.current.view).toEqual(INITIAL_VIEW)
  })

  it('commits one render per animation frame however many moves arrive', () => {
    const { hook, renders } = setup()
    const before = renders()
    act(() => {
      for (let i = 1; i <= 10; i++) hook.result.current.set({ z: 2, tx: i, ty: 0 })
    })
    flush()
    expect(renders() - before).toBe(1)
  })

  it('commits the last view of the frame', () => {
    const { hook } = setup()
    act(() => {
      for (let i = 1; i <= 10; i++) hook.result.current.set({ z: 2, tx: i, ty: 0 })
    })
    flush()
    expect(hook.result.current.view).toEqual({ z: 2, tx: 10, ty: 0 })
  })
})
