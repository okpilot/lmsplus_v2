import { describe, expect, it } from 'vitest'
import {
  clampView,
  fitSize,
  INITIAL_VIEW,
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEP,
  zoomAt,
} from './figure-view'

const stage = { w: 800, h: 600 }
const base = { w: 800, h: 400 }

describe('figure view constants', () => {
  it('limits zoom to 1..8 with a 1.25 step and starts at 100% unpanned', () => {
    expect([MIN_ZOOM, MAX_ZOOM, ZOOM_STEP]).toEqual([1, 8, 1.25])
    expect(INITIAL_VIEW).toEqual({ z: 1, tx: 0, ty: 0 })
  })
})

describe('fitSize', () => {
  it('contains a wide image inside the stage keeping its aspect ratio', () => {
    expect(fitSize({ natural: { w: 2000, h: 1000 }, stage })).toEqual({ w: 800, h: 400 })
  })

  it('contains a tall image inside the stage keeping its aspect ratio', () => {
    expect(fitSize({ natural: { w: 500, h: 1000 }, stage })).toEqual({ w: 300, h: 600 })
  })
})

describe('clampView', () => {
  it('clamps zoom to the 1..8 range', () => {
    expect(clampView({ view: { z: 20, tx: 0, ty: 0 }, stage, base }).z).toBe(8)
    expect(clampView({ view: { z: 0.2, tx: 0, ty: 0 }, stage, base }).z).toBe(1)
  })

  it('centres the image when it is smaller than the stage', () => {
    const v = clampView({ view: { z: 1, tx: 300, ty: -300 }, stage, base })
    expect(v).toEqual({ z: 1, tx: 0, ty: 0 })
  })

  it('binds the pan to the image edges when it is larger than the stage', () => {
    const v = clampView({ view: { z: 2, tx: 5000, ty: -5000 }, stage, base })
    expect(v).toEqual({ z: 2, tx: 400, ty: -100 })
  })
})

describe('zoomAt', () => {
  it('keeps the point under the cursor fixed while zooming in', () => {
    const at = { x: 600, y: 300 }
    const v = zoomAt({ view: INITIAL_VIEW, factor: 2, at, stage, base })
    expect(v.z).toBe(2)
    const before = { x: at.x - (stage.w - base.w) / 2, y: at.y - (stage.h - base.h) / 2 }
    const left = (stage.w - base.w * v.z) / 2 + v.tx
    const top = (stage.h - base.h * v.z) / 2 + v.ty
    expect((at.x - left) / v.z).toBeCloseTo(before.x, 5)
    expect((at.y - top) / v.z).toBeCloseTo(before.y, 5)
  })

  it('never zooms past 8 or below 1', () => {
    expect(
      zoomAt({ view: { z: 7, tx: 0, ty: 0 }, factor: 5, at: { x: 400, y: 300 }, stage, base }).z,
    ).toBe(8)
    expect(zoomAt({ view: INITIAL_VIEW, factor: 0.1, at: { x: 400, y: 300 }, stage, base }).z).toBe(
      1,
    )
  })
})
