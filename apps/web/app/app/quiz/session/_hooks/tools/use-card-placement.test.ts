import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCardPlacement } from './use-card-placement'

const CARD_W = 300
const CARD_H = 200

let size = { w: 800, h: 600 }
let observers: ResizeObserverCallback[]
let card: HTMLDivElement

function sizeOf(el: HTMLElement, axis: 'w' | 'h') {
  if (el === card) return axis === 'w' ? CARD_W : CARD_H
  return size[axis]
}

beforeEach(() => {
  size = { w: 800, h: 600 }
  observers = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        observers.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  for (const [prop, axis] of [
    ['clientWidth', 'w'],
    ['offsetWidth', 'w'],
    ['clientHeight', 'h'],
    ['offsetHeight', 'h'],
  ] as const) {
    vi.spyOn(HTMLElement.prototype, prop, 'get').mockImplementation(function (this: HTMLElement) {
      return sizeOf(this, axis)
    })
  }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const width = sizeOf(this, 'w')
    const height = sizeOf(this, 'h')
    return { left: 0, top: 0, x: 0, y: 0, width, height, right: width, bottom: height } as DOMRect
  })
  const container = document.createElement('div')
  card = document.createElement('div')
  container.appendChild(card)
  document.body.appendChild(container)
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mount(pos: { x: number; y: number } | undefined) {
  const onMove = vi.fn()
  const root = { current: card }
  const hook = renderHook(
    (p: { pos: { x: number; y: number } | undefined }) =>
      useCardPlacement({ root, pos: p.pos, minimised: false, desktop: true, onMove }),
    { initialProps: { pos } },
  )
  return { onMove, ...hook }
}

function resizeTo(w: number, h: number) {
  size = { w, h }
  for (const cb of observers) cb([], {} as ResizeObserver)
}

describe('card placement on stage resize', () => {
  it('follows the bottom-right corner with a 16 px margin while the card sits at the default position', () => {
    const { onMove, rerender } = mount(undefined)
    expect(onMove).toHaveBeenLastCalledWith({ x: 800 - CARD_W - 16, y: 600 - CARD_H - 16 })
    rerender({ pos: { x: 800 - CARD_W - 16, y: 600 - CARD_H - 16 } })
    resizeTo(600, 500)
    expect(onMove).toHaveBeenLastCalledWith({ x: 600 - CARD_W - 16, y: 500 - CARD_H - 16 })
  })

  it('only clamps a moved card into the smaller stage instead of following the corner', () => {
    const { onMove } = mount({ x: 450, y: 350 })
    expect(onMove).toHaveBeenCalledTimes(0)
    resizeTo(500, 400)
    expect(onMove).toHaveBeenLastCalledWith({ x: 500 - CARD_W, y: 400 - CARD_H })
  })

  it('leaves a moved card alone when it still fits after a resize', () => {
    const { onMove } = mount({ x: 100, y: 100 })
    resizeTo(1000, 700)
    expect(onMove).toHaveBeenCalledTimes(0)
  })
})
