import { describe, expect, it } from 'vitest'
import {
  clampView,
  FC_FIT,
  FC_SIZE_DEFAULT,
  FC_SIZE_MIN,
  FC_ZOOM_MAX,
  FC_ZOOM_MIN,
  maxFaceSize,
  wheelZoom,
  zoomView,
} from './fc-view'

describe('flight computer view constants', () => {
  it('fits at zoom 1 and defaults to a 320 px face', () => {
    expect([FC_FIT.z, FC_ZOOM_MIN, FC_ZOOM_MAX, FC_SIZE_DEFAULT, FC_SIZE_MIN]).toEqual([
      1, 1, 4, 320, 260,
    ])
  })
})

describe('clampView', () => {
  it('limits the zoom to 1..4', () => {
    expect([clampView({ z: 0.3, fx: 0, fy: 0 }).z, clampView({ z: 12, fx: 0, fy: 0 }).z]).toEqual([
      1, 4,
    ])
  })

  it('keeps a valid zoom unchanged', () => {
    expect(clampView({ z: 2.5, fx: 0, fy: 0 }).z).toBe(2.5)
  })
})

describe('wheelZoom', () => {
  it('zooms in for a negative delta and out for a positive delta', () => {
    expect(wheelZoom(2, -100)).toBeCloseTo(2 * Math.exp(0.15), 6)
    expect(wheelZoom(2, 100)).toBeCloseTo(2 * Math.exp(-0.15), 6)
  })

  it('stays within 1..4', () => {
    expect(wheelZoom(1, 5000)).toBe(1)
    expect(wheelZoom(4, -5000)).toBe(4)
  })
})

describe('zoomView', () => {
  const size = 320
  it('clamps the requested zoom to 1..4', () => {
    expect(zoomView(FC_FIT, 9, { x: 100, y: 100 }, size).z).toBe(4)
    expect(zoomView({ z: 2, fx: 0, fy: 0 }, 0.1, { x: 100, y: 100 }, size).z).toBe(1)
  })

  it('returns to the starting view when zoomed in and out about the same point', () => {
    const at = { x: 250, y: 90 }
    const zoomed = zoomView(FC_FIT, 2, at, size)
    const back = zoomView(zoomed, 1, at, size)
    expect(back.z).toBe(1)
    expect(back.fx).toBeCloseTo(FC_FIT.fx, 6)
    expect(back.fy).toBeCloseTo(FC_FIT.fy, 6)
  })

  it('moves the view differently for a corner pointer than for the centre pointer', () => {
    const corner = zoomView(FC_FIT, 2, { x: 300, y: 300 }, size)
    const centre = zoomView(FC_FIT, 2, { x: 160, y: 160 }, size)
    expect([corner.fx, corner.fy]).not.toEqual([centre.fx, centre.fy])
  })
})

describe('maxFaceSize', () => {
  it('fits a short viewport after the window chrome and margin', () => {
    const s = maxFaceSize({ w: 1000, h: 500 }, 100, 8)
    expect(s).toBeLessThanOrEqual(400)
    expect(s).toBeGreaterThan(300)
  })

  it('fits a narrow viewport width', () => {
    expect(maxFaceSize({ w: 400, h: 1000 }, 100, 8)).toBeLessThanOrEqual(400)
  })

  it('shrinks as the chrome grows', () => {
    expect(maxFaceSize({ w: 1000, h: 500 }, 200, 8)).toBeLessThan(
      maxFaceSize({ w: 1000, h: 500 }, 100, 8),
    )
  })
})

describe('maxFaceSize on a short viewport', () => {
  it('fits a 360 px tall viewport after chrome and margin but never below 160', () => {
    const s = maxFaceSize({ w: 1024, h: 360 }, 150, 8)
    expect(s).toBeLessThanOrEqual(360 - 150 - 16)
    expect(s).toBeGreaterThanOrEqual(160)
  })

  it('leaves a large viewport unchanged by the floor', () => {
    expect(maxFaceSize({ w: 1600, h: 1200 }, 120, 8)).toBeGreaterThanOrEqual(600)
  })
})
