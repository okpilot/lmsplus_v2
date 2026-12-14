import { describe, expect, it } from 'vitest'
import { clampWindowPos } from './clamp'
import { defaultWindowPos } from './default-window-pos'

const size = { w: 320, h: 400 }
const viewport = { w: 1280, h: 900 }
const rect = (left: number, right: number, top = 100, bottom = 800) => ({
  left,
  right,
  top,
  bottom,
})

describe('defaultWindowPos', () => {
  it('sits left of the question column with the column-to-rail gap and the column top', () => {
    // gap 24; inset = 1280 - 1200 = 80; x = 500 - 24 - 320 = 156
    const pos = defaultWindowPos({
      column: rect(500, 900),
      rail: rect(924, 1200),
      viewport,
      size,
    })
    expect(pos).toEqual({ x: 156, y: 100 })
  })

  it('keeps the bottom of a tall window inside a short viewport when it sits left', () => {
    const pos = defaultWindowPos({
      column: rect(500, 900, 130, 590),
      rail: rect(924, 944),
      viewport: { w: 1024, h: 600 },
      size: { w: 320, h: 520 },
    })
    expect(pos).toEqual({ x: 156, y: 80 })
  })

  it('stays left when the window exactly reaches the inset', () => {
    // x = 424 - 24 - 320 = 80 = inset
    const pos = defaultWindowPos({
      column: rect(424, 900),
      rail: rect(924, 1200),
      viewport,
      size,
    })
    expect(pos).toEqual({ x: 80, y: 100 })
  })

  it('moves to the bottom-right corner when it is one pixel short of the inset', () => {
    const pos = defaultWindowPos({
      column: rect(423, 900),
      rail: rect(924, 1200),
      viewport,
      size,
    })
    expect(pos).toEqual({ x: 1280 - 320 - 80, y: 900 - 400 - 80 })
  })

  it('goes to the corner when the rail is stacked with the column', () => {
    const pos = defaultWindowPos({
      column: rect(16, 900),
      rail: rect(16, 1264, 820, 1000),
      viewport,
      size,
    })
    expect(pos).toEqual({ x: 1280 - 320 - 16, y: 900 - 400 - 16 })
  })

  it('uses a 16px inset when the rail touches the viewport edge', () => {
    // inset 16; x = 400 - 24 - 320 = 56 >= 16
    const pos = defaultWindowPos({
      column: rect(400, 900),
      rail: rect(924, 1280),
      viewport,
      size,
    })
    expect(pos).toEqual({ x: 56, y: 100 })
  })

  it('returns a clamped position when the viewport is smaller than the window', () => {
    const small = { w: 300, h: 200 }
    const pos = defaultWindowPos({
      column: rect(10, 280),
      rail: rect(290, 300),
      viewport: small,
      size,
    })
    expect(pos).toEqual(clampWindowPos({ pos, size, viewport: small }))
    expect(pos.y).toBe(0)
  })
})

describe('defaultWindowPos under a sticky header', () => {
  it('moves a window above the header down to the header bottom', () => {
    const pos = defaultWindowPos({
      column: rect(500, 900, -300, 800),
      rail: rect(924, 1200),
      viewport,
      size,
      minTop: 56,
    })
    expect(pos).toEqual({ x: 156, y: 56 })
  })

  it('keeps the column top when it is already below the header', () => {
    const pos = defaultWindowPos({
      column: rect(500, 900, 80, 800),
      rail: rect(924, 1200),
      viewport,
      size,
      minTop: 56,
    })
    expect(pos).toEqual({ x: 156, y: 80 })
  })

  it('lets the viewport bottom win over the header when the window is tall', () => {
    const pos = defaultWindowPos({
      column: rect(500, 900, -300, 590),
      rail: rect(924, 1200),
      viewport: { w: 1280, h: 600 },
      size: { w: 320, h: 560 },
      minTop: 56,
    })
    expect(pos).toEqual({ x: 156, y: 40 })
  })

  it('lets the viewport bottom win over the header at the corner', () => {
    const pos = defaultWindowPos({
      column: rect(16, 900),
      rail: rect(16, 1264, 820, 1000),
      viewport: { w: 1280, h: 450 },
      size,
      minTop: 56,
    })
    expect(pos).toEqual({ x: 1280 - 320 - 16, y: 50 })
  })
})
