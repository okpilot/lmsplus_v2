import { describe, expect, it } from 'vitest'
import {
  clampCentre,
  clampDividers,
  DEFAULT_DIVIDERS,
  DEFAULT_PROTRACTOR,
  dividersFromTips,
  dividersGeometry,
  HEAD_HEIGHT,
  PROTRACTOR_BAND,
  PROTRACTOR_UNITS,
  ROTATE_CURSOR,
} from './chart-tools'

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
})
const pose = (spread: number, rotation = 0) => ({ x: 0.5, y: 0.25, rotation, spread })

describe('chart tool constants', () => {
  it('sizes the protractor as 0.32 of the image width with a band of 12/128', () => {
    expect(PROTRACTOR_UNITS).toBe(0.32)
    expect(PROTRACTOR_BAND).toBeCloseTo(12 / 128, 10)
    expect(HEAD_HEIGHT).toBe(60)
  })

  it('places the default protractor and dividers as fractions of the image', () => {
    expect(DEFAULT_PROTRACTOR(0.5)).toEqual({ x: 0.4, y: 0.25, rotation: 0 })
    expect(DEFAULT_DIVIDERS(0.5)).toEqual({ x: 0.6, y: 0.275, rotation: 0, spread: 0.16 })
  })
})

describe('dividersGeometry', () => {
  it('puts the tips on either side of the pose centre by the spread in image widths', () => {
    const w = 800
    const g = dividersGeometry(pose(0.16), w)
    expect(g.a.x).toBeCloseTo(0.5 * w - 0.08 * w, 6)
    expect(g.b.x).toBeCloseTo(0.5 * w + 0.08 * w, 6)
    expect(g.a.y).toBeCloseTo(0.25 * w, 6)
    expect(g.b.y).toBeCloseTo(0.25 * w, 6)
  })

  it.each([0, 0.05, 0.16, 3])(
    'keeps the head 60 px above the tip midpoint at spread %s',
    (spread) => {
      for (const w of [300, 1200, 2400]) {
        const g = dividersGeometry(pose(spread), w)
        const m = mid(g.a, g.b)
        expect(dist(g.hinge, m)).toBeCloseTo(60, 6)
        expect(g.hinge.x).toBeCloseTo(m.x, 6)
        expect(g.hinge.y).toBeCloseTo(m.y - 60, 6)
      }
    },
  )

  it('turns the head with the rotation and keeps it 60 px from the midpoint', () => {
    const g = dividersGeometry(pose(0.2, 90), 1000)
    const m = mid(g.a, g.b)
    expect(g.hinge.x).toBeCloseTo(m.x + 60, 6)
    expect(g.hinge.y).toBeCloseTo(m.y, 6)
  })

  it('puts the knob 30 px beyond the hinge on the same axis', () => {
    const g = dividersGeometry(pose(0.16), 800)
    const m = mid(g.a, g.b)
    expect(dist(g.knob, g.hinge)).toBeCloseTo(30, 6)
    expect(dist(g.knob, m)).toBeCloseTo(90, 6)
  })

  it('does not cap the spread below the sanity bound of 10 image widths', () => {
    const g = dividersGeometry(pose(8), 100)
    expect(dist(g.a, g.b)).toBeCloseTo(800, 6)
  })
})

describe('dividersFromTips', () => {
  it('reads the pose back from the tips', () => {
    const w = 800
    const prev = pose(0.16)
    const g = dividersGeometry(prev, w)
    const back = dividersFromTips(g.a, g.b, prev, w)
    expect(back.x).toBeCloseTo(prev.x, 6)
    expect(back.y).toBeCloseTo(prev.y, 6)
    expect(back.spread).toBeCloseTo(prev.spread, 6)
    expect(back.rotation % 360).toBeCloseTo(0, 6)
  })

  it('takes the rotation from the line between the tips', () => {
    const dy = 100 * Math.tan((60 * Math.PI) / 180)
    const back = dividersFromTips({ x: 100, y: 100 }, { x: 200, y: 100 + dy }, pose(0.2), 1000)
    expect(back.rotation).toBeCloseTo(60, 6)
    expect(back.spread).toBeCloseTo(0.2, 6)
    expect(back.x).toBeCloseTo(0.15, 6)
    expect(back.y).toBeCloseTo((100 + dy / 2) / 1000, 6)
  })

  it('keeps the line rotation when it is exactly 90 degrees from the previous one', () => {
    const back = dividersFromTips({ x: 100, y: 100 }, { x: 100, y: 300 }, pose(0.2), 1000)
    expect(back.rotation).toBeCloseTo(90, 6)
  })

  it('turns the line by 180 when it is more than 90 degrees from the previous rotation', () => {
    const t = (100 * Math.PI) / 180
    const b = { x: 100 + 200 * Math.cos(t), y: 100 + 200 * Math.sin(t) }
    const back = dividersFromTips({ x: 100, y: 100 }, b, pose(0.2, 0), 1000)
    expect(((back.rotation % 360) + 360) % 360).toBeCloseTo(280, 6)
  })

  it('keeps the head above the tips when one tip is pulled across the other', () => {
    const back = dividersFromTips(
      { x: 500, y: 300 },
      { x: 400, y: 300 },
      { x: 0.45, y: 0.3, rotation: 0, spread: 0.1 },
      1000,
    )
    expect(back.rotation).toBeCloseTo(0, 6)
    expect(back.spread).toBeCloseTo(0.1, 6)
    expect(back.x).toBeCloseTo(0.45, 6)
    expect(back.y).toBeCloseTo(0.3, 6)
    const g = dividersGeometry(back, 1000)
    expect(g.hinge.y).toBeLessThan(Math.min(g.a.y, g.b.y))
  })

  it('follows a line at 180 degrees when the previous rotation is 180', () => {
    const back = dividersFromTips(
      { x: 500, y: 300 },
      { x: 400, y: 300 },
      { x: 0.45, y: 0.3, rotation: 180, spread: 0.1 },
      1000,
    )
    expect(back.rotation).toBeCloseTo(180, 6)
  })

  it('keeps the previous rotation when the tips are closer than the minimum spread', () => {
    const prev = pose(0.1, 37)
    const back = dividersFromTips({ x: 400, y: 100 }, { x: 403, y: 100 }, prev, 1000)
    expect(back.rotation).toBeCloseTo(37, 6)
  })
})

describe('clampCentre', () => {
  it('leaves a centre inside the figure alone', () => {
    expect(clampCentre({ x: 0.3, y: 0.2 }, 0.5)).toEqual({ x: 0.3, y: 0.2 })
  })

  it('pulls a centre outside the figure back to its edge', () => {
    expect(clampCentre({ x: -2, y: 9 }, 0.5)).toEqual({ x: 0, y: 0.5 })
    expect(clampCentre({ x: 4, y: -1 }, 0.5)).toEqual({ x: 1, y: 0 })
  })
})

describe('clampDividers', () => {
  const EPS = 1e-9
  const inside = (
    p: { x: number; y: number; rotation: number; spread: number },
    aspect: number,
  ) => {
    const g = dividersGeometry(p, 1)
    for (const t of [g.a, g.b]) {
      expect(t.x).toBeGreaterThanOrEqual(-EPS)
      expect(t.x).toBeLessThanOrEqual(1 + EPS)
      expect(t.y).toBeGreaterThanOrEqual(-EPS)
      expect(t.y).toBeLessThanOrEqual(aspect + EPS)
    }
  }

  it('shifts the midpoint and keeps spread and rotation when a tip would leave the figure', () => {
    const out = clampDividers({ x: 0.95, y: 0.3, rotation: 0, spread: 0.16 }, 0.667)
    expect(out.spread).toBeCloseTo(0.16, 9)
    expect(out.rotation).toBeCloseTo(0, 9)
    expect(out.x).toBeCloseTo(0.92, 9)
    expect(out.y).toBeCloseTo(0.3, 9)
    inside(out, 0.667)
  })

  it('returns a pose already inside the figure unchanged', () => {
    const p = { x: 0.5, y: 0.25, rotation: 30, spread: 0.2 }
    expect(clampDividers(p, 0.667)).toEqual(p)
  })

  it('centres the axis the dividers are too wide for and keeps the other axis', () => {
    const out = clampDividers({ x: 0.9, y: 0.3, rotation: 0, spread: 1.2 }, 0.667)
    expect(out.x).toBeCloseTo(0.5, 9)
    expect(out.y).toBeCloseTo(0.3, 9)
    expect(out.spread).toBeCloseTo(1, 9)
    inside(out, 0.667)
  })

  it('keeps the angle and shrinks the spread to the figure when a 45 degree pair is too tall', () => {
    const out = clampDividers({ x: 0.5, y: 0.25, rotation: 45, spread: 0.8 }, 0.5)
    expect(out.rotation).toBeCloseTo(45, 9)
    expect(out.spread).toBeCloseTo(0.5 / Math.sin(Math.PI / 4), 9)
    inside(out, 0.5)
  })

  it.each([
    [{ x: 0.5, y: 0.3, rotation: 30, spread: 1.5 }, 0.5],
    [{ x: 0.5, y: 0.3, rotation: 45, spread: 0.9 }, 0.6],
  ])('keeps the angle and both tips inside for an oversize pair %j', (pose, aspect) => {
    const out = clampDividers(pose, aspect)
    expect(out.rotation).toBeCloseTo(pose.rotation, 9)
    expect(out.spread).toBeLessThan(pose.spread)
    inside(out, aspect)
  })
})

describe('rotate cursor', () => {
  it('is the rotate image with its hotspot at the centre and a grab fallback', () => {
    expect(ROTATE_CURSOR).toContain('rotate-cursor.svg')
    expect(ROTATE_CURSOR).toContain('12 12')
    expect(ROTATE_CURSOR).toMatch(/, grab$/)
  })
})
