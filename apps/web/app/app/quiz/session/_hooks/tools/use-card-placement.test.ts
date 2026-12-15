import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCardPlacement } from './use-card-placement'

const CARD_W = 300
const CARD_H = 200
const FOLDED_H = 40

let size = { w: 800, h: 600 }
let observers: ResizeObserverCallback[]
let card: HTMLDivElement
let cardH = CARD_H

function sizeOf(el: HTMLElement, axis: 'w' | 'h') {
  if (el === card) return axis === 'w' ? CARD_W : cardH
  return size[axis]
}

beforeEach(() => {
  cardH = CARD_H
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
    (p: { pos: { x: number; y: number } | undefined; minimised?: boolean }) =>
      useCardPlacement({
        root,
        pos: p.pos,
        minimised: p.minimised ?? false,
        desktop: true,
        onMove,
      }),
    { initialProps: { pos } as { pos: { x: number; y: number } | undefined; minimised?: boolean } },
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

type Pos = { x: number; y: number }
type Harness = ReturnType<typeof mount>

function fold(h: Harness, pos: Pos) {
  h.result.current.markFold()
  cardH = FOLDED_H
  h.rerender({ pos, minimised: true })
}

function restore(h: Harness, pos: Pos, fullH: number) {
  h.result.current.markFold()
  cardH = fullH
  h.rerender({ pos, minimised: false })
}

function commit(h: Harness, minimised: boolean) {
  const last = h.onMove.mock.lastCall?.[0] as Pos
  h.rerender({ pos: last, minimised })
  return last
}

describe('card placement on fold and restore', () => {
  it.each([
    ['a tall card whose top is above the midline', 400],
    ['a short card', CARD_H],
  ])('keeps %s on the bottom-right corner through fold, stage resize and restore', (_n, fullH) => {
    cardH = fullH
    const h = mount(undefined)
    const start = commit(h, false)
    expect(start).toEqual({ x: 800 - CARD_W - 16, y: 600 - fullH - 16 })

    fold(h, start)
    expect(commit(h, true)).toEqual({ x: 800 - CARD_W - 16, y: 600 - FOLDED_H - 16 })

    resizeTo(1000, 700)
    expect(h.onMove.mock.lastCall?.[0]).toEqual({ x: 1000 - CARD_W - 16, y: 700 - FOLDED_H - 16 })
    const folded = commit(h, true)

    restore(h, folded, fullH)
    expect(h.onMove.mock.lastCall?.[0]).toEqual({ x: 1000 - CARD_W - 16, y: 700 - fullH - 16 })
  })

  it('puts a default card taller than the stage height minus 32 px on the corner with a 16 px margin when folded', () => {
    cardH = 580
    const h = mount(undefined)
    const start = commit(h, false)
    expect(start).toEqual({ x: 800 - CARD_W - 16, y: 600 - 580 - 16 })
    fold(h, start)
    expect(h.onMove.mock.lastCall?.[0]).toEqual({
      x: 800 - CARD_W - 16,
      y: 600 - FOLDED_H - 16,
    })
  })

  it('keeps a moved card, folded, where it folded when the stage grows', () => {
    const moved = { x: 450, y: 350 }
    const h = mount(moved)
    fold(h, moved)
    const folded = commit(h, true)
    expect(folded).toEqual({ x: 450, y: 350 + CARD_H - FOLDED_H })
    const calls = h.onMove.mock.calls.length
    resizeTo(1000, 700)
    expect(h.onMove.mock.calls.length).toBe(calls)
    expect(h.onMove.mock.lastCall?.[0]).toEqual(folded)
  })
})
