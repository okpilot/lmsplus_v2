import { describe, expect, it } from 'vitest'
import { clampPoint, clampWindowPos } from './clamp'

const viewport = { w: 375, h: 667 }
const size = { w: 320, h: 400 }

describe('clampWindowPos', () => {
  it('pulls a far top-left position back so 64px of width and the title bar stay on screen', () => {
    expect(clampWindowPos({ pos: { x: -1000, y: -1000 }, size, viewport })).toEqual({
      x: -256,
      y: 0,
    })
  })

  it('pulls a far bottom-right position back inside the viewport', () => {
    expect(clampWindowPos({ pos: { x: 1000, y: 1000 }, size, viewport })).toEqual({
      x: 311,
      y: 267,
    })
  })

  it('keeps the bottom of a window that fits inside the viewport', () => {
    expect(
      clampWindowPos({
        pos: { x: 100, y: 300 },
        size: { w: 320, h: 520 },
        viewport: { w: 1024, h: 600 },
      }),
    ).toEqual({ x: 100, y: 80 })
  })

  it('pins the top of a window taller than the viewport at 0', () => {
    expect(
      clampWindowPos({
        pos: { x: 100, y: 300 },
        size: { w: 320, h: 700 },
        viewport: { w: 1024, h: 600 },
      }),
    ).toEqual({ x: 100, y: 0 })
  })

  it('keeps the title-bar-only bound when the window size is unmeasured', () => {
    expect(
      clampWindowPos({
        pos: { x: 10, y: 1000 },
        size: { w: 0, h: 0 },
        viewport,
      }),
    ).toEqual({ x: 10, y: 627 })
  })

  it('leaves an on-screen position unchanged', () => {
    expect(clampWindowPos({ pos: { x: 10, y: 10 }, size, viewport })).toEqual({ x: 10, y: 10 })
  })

  it('treats a non-finite coordinate as 0 on that axis', () => {
    expect(clampWindowPos({ pos: { x: Number.NaN, y: 20 }, size, viewport })).toEqual({
      x: 0,
      y: 20,
    })
    expect(clampWindowPos({ pos: { x: 20, y: Number.NaN }, size, viewport })).toEqual({
      x: 20,
      y: 0,
    })
  })

  it('keeps a window narrower than 64px fully inside horizontally', () => {
    const narrow = { w: 50, h: 100 }
    expect(clampWindowPos({ pos: { x: -500, y: 5 }, size: narrow, viewport })).toEqual({
      x: 0,
      y: 5,
    })
    expect(clampWindowPos({ pos: { x: 500, y: 5 }, size: narrow, viewport })).toEqual({
      x: 325,
      y: 5,
    })
  })

  it('returns the same result when applied twice', () => {
    const once = clampWindowPos({ pos: { x: -1000, y: 1000 }, size, viewport })
    expect(clampWindowPos({ pos: once, size, viewport })).toEqual(once)
  })
})

describe('clampPoint', () => {
  it('keeps a point inside the viewport rectangle', () => {
    expect(clampPoint({ pos: { x: -5, y: 900 }, viewport })).toEqual({ x: 0, y: 667 })
    expect(clampPoint({ pos: { x: 500, y: -1 }, viewport })).toEqual({ x: 375, y: 0 })
    expect(clampPoint({ pos: { x: 100, y: 200 }, viewport })).toEqual({ x: 100, y: 200 })
  })
})
