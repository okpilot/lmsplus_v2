import { describe, expect, it } from 'vitest'
import { MAX_PEN_POINTS } from './figure-marks'
import * as markPath from './mark-path'
import {
  appendPenPoint,
  finishMark,
  markPathD,
  toNormalised,
  toNormalisedUnclamped,
} from './mark-path'

const nums = (d: string): number[] => (d.match(/-?\d*\.?\d+/g) ?? []).map(Number)
const size = { w: 1000, h: 300 }
const rect = { left: 100, top: 50, width: 400, height: 200 }

describe('markPathD', () => {
  it('draws a pen mark as a polyline through every point', () => {
    const d = markPathD(
      {
        colour: 'red',
        kind: 'pen',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.2, y: 0.3 },
          { x: 0.4, y: 0.2 },
        ],
      },
      size,
    )
    expect(d.startsWith('M')).toBe(true)
    expect(nums(d)).toEqual([100, 30, 200, 90, 400, 60])
  })

  it('draws a line as one straight segment from a to b', () => {
    const d = markPathD(
      {
        colour: 'blue',
        kind: 'line',
        a: { x: 0.1, y: 0.2 },
        b: { x: 0.8, y: 0.9 },
      },
      size,
    )
    expect(nums(d)).toEqual([100, 60, 800, 270])
    expect(d).not.toMatch(/A/)
  })

  it('draws a rectangle through its four corners and closes it', () => {
    const d = markPathD(
      {
        colour: 'green',
        kind: 'rect',
        a: { x: 0.1, y: 0.2 },
        b: { x: 0.5, y: 0.6 },
      },
      size,
    )
    expect(d).toMatch(/Z/i)
    const xs = new Set(nums(d))
    expect([...xs].sort((p, q) => p - q)).toEqual([60, 100, 180, 500])
  })

  it('draws an ellipse as two arcs', () => {
    const d = markPathD(
      {
        colour: 'black',
        kind: 'ellipse',
        a: { x: 0.1, y: 0.2 },
        b: { x: 0.5, y: 0.6 },
      },
      size,
    )
    expect(d.match(/A/g)).toHaveLength(2)
  })
})

describe('toNormalised', () => {
  it('maps the corners and the centre of a scaled and translated rect', () => {
    expect(toNormalised({ x: 100, y: 50 }, rect)).toEqual({ x: 0, y: 0 })
    expect(toNormalised({ x: 500, y: 250 }, rect)).toEqual({ x: 1, y: 1 })
    expect(toNormalised({ x: 300, y: 150 }, rect)).toEqual({ x: 0.5, y: 0.5 })
  })

  it('clamps a point outside the rect to 0..1', () => {
    expect(toNormalised({ x: 0, y: 1000 }, rect)).toEqual({ x: 0, y: 1 })
  })

  it('returns null for a zero-size rect', () => {
    expect(toNormalised({ x: 1, y: 1 }, { left: 0, top: 0, width: 0, height: 10 })).toBeNull()
  })
})

describe('toNormalisedUnclamped', () => {
  it('passes a point outside the rect through below 0 and above 1', () => {
    expect(toNormalisedUnclamped({ x: 0, y: 350 }, rect)).toEqual({ x: -0.25, y: 1.5 })
    expect(toNormalisedUnclamped({ x: 600, y: 50 }, rect)).toEqual({ x: 1.25, y: 0 })
  })

  it('returns null for a zero-size rect', () => {
    expect(
      toNormalisedUnclamped({ x: 1, y: 1 }, { left: 0, top: 0, width: 0, height: 10 }),
    ).toBeNull()
  })
})

describe('appendPenPoint', () => {
  const minStep = 0.01
  it('ignores a point closer than the minimum step', () => {
    const pts = [{ x: 0.5, y: 0.5 }]
    expect(appendPenPoint(pts, { x: 0.504, y: 0.5 }, minStep)).toHaveLength(1)
  })

  it('keeps a point at or beyond the minimum step', () => {
    const pts = [{ x: 0.5, y: 0.5 }]
    expect(appendPenPoint(pts, { x: 0.52, y: 0.5 }, minStep)).toHaveLength(2)
  })

  it('takes the same decision for the same screen distance at zoom 1 and zoom 4', () => {
    const step = (w: number) => 2 / w
    const dist = (w: number) => 3 / w
    const at = (w: number) =>
      appendPenPoint([{ x: 0.1, y: 0.1 }], { x: 0.1 + dist(w), y: 0.1 }, step(w)).length
    expect(at(400)).toBe(at(1600))
  })

  it('ignores points past the pen point cap', () => {
    const pts = Array.from({ length: MAX_PEN_POINTS }, (_, i) => ({
      x: i / (MAX_PEN_POINTS * 2),
      y: 0,
    }))
    expect(appendPenPoint(pts, { x: 0.9, y: 0.9 }, 0)).toHaveLength(MAX_PEN_POINTS)
  })
})

describe('finishMark', () => {
  it('turns a single-point pen into a dot of two equal points', () => {
    const m = finishMark({ colour: 'red', kind: 'pen', points: [{ x: 0.3, y: 0.4 }] })
    expect(m).toEqual({
      colour: 'red',
      kind: 'pen',
      points: [
        { x: 0.3, y: 0.4 },
        { x: 0.3, y: 0.4 },
      ],
    })
  })

  it('keeps a pen stroke of five points', () => {
    const points = [0, 1, 2, 3, 4].map((i) => ({ x: 0.1 * i, y: 0.1 * i }))
    const m = finishMark({ colour: 'red', kind: 'pen', points })
    expect(m && m.kind === 'pen' ? m.points : []).toHaveLength(5)
  })

  it('drops a shape smaller than 0.003 in both axes', () => {
    expect(
      finishMark({ colour: 'red', kind: 'rect', a: { x: 0.5, y: 0.5 }, b: { x: 0.501, y: 0.502 } }),
    ).toBeNull()
  })

  it('keeps a shape that is large enough in one axis', () => {
    const m = finishMark({
      colour: 'red',
      kind: 'line',
      a: { x: 0.5, y: 0.5 },
      b: { x: 0.7, y: 0.5 },
    })
    expect(m).toEqual({ colour: 'red', kind: 'line', a: { x: 0.5, y: 0.5 }, b: { x: 0.7, y: 0.5 } })
  })

  it('drops an ellipse dragged only vertically', () => {
    expect(
      finishMark({ colour: 'red', kind: 'ellipse', a: { x: 0.5, y: 0.2 }, b: { x: 0.5, y: 0.7 } }),
    ).toBeNull()
  })

  it('drops an ellipse dragged only horizontally', () => {
    expect(
      finishMark({ colour: 'red', kind: 'ellipse', a: { x: 0.2, y: 0.5 }, b: { x: 0.7, y: 0.5 } }),
    ).toBeNull()
  })

  it('keeps an ellipse that is large enough on both axes', () => {
    const m = finishMark({
      colour: 'red',
      kind: 'ellipse',
      a: { x: 0.2, y: 0.2 },
      b: { x: 0.4, y: 0.3 },
    })
    expect(m).toEqual({
      colour: 'red',
      kind: 'ellipse',
      a: { x: 0.2, y: 0.2 },
      b: { x: 0.4, y: 0.3 },
    })
  })

  it('keeps a rectangle dragged only vertically', () => {
    const m = finishMark({
      colour: 'red',
      kind: 'rect',
      a: { x: 0.5, y: 0.2 },
      b: { x: 0.5, y: 0.7 },
    })
    expect(m).toEqual({ colour: 'red', kind: 'rect', a: { x: 0.5, y: 0.2 }, b: { x: 0.5, y: 0.7 } })
  })

  it('caps a pen stroke at MAX_PEN_POINTS', () => {
    const points = Array.from({ length: MAX_PEN_POINTS + 50 }, (_, i) => ({ x: i / 5000, y: 0.1 }))
    const m = finishMark({ colour: 'red', kind: 'pen', points })
    expect(m && m.kind === 'pen' ? m.points.length : -1).toBe(MAX_PEN_POINTS)
  })
})

describe('clipSegment', () => {
  const clip = (a: [number, number], b: [number, number]) =>
    markPath.clipSegment({ x: a[0], y: a[1] }, { x: b[0], y: b[1] })

  it('ends a segment on the right edge keeping its slope when the end lies beyond it', () => {
    const r = clip([0.5, 0.5], [2.5, 1.0])
    expect(r.x).toBe(1)
    expect(r.y).toBeCloseTo(0.625, 9)
    expect((r.y - 0.5) / (r.x - 0.5)).toBeCloseTo(0.25, 9)
  })

  it('returns an end point inside the figure unchanged', () => {
    const b = { x: 0.7, y: 0.2 }
    expect(markPath.clipSegment({ x: 0.5, y: 0.5 }, b)).toEqual(b)
  })

  it('returns an end point exactly on the edge unchanged', () => {
    expect(clip([0.5, 0.5], [1, 0.75])).toEqual({ x: 1, y: 0.75 })
  })

  it('returns the start point when it lies on the edge and the end points outward', () => {
    expect(clip([1, 0.5], [2, 0.5])).toEqual({ x: 1, y: 0.5 })
  })

  it('ends on the corner when both axes cross at the same distance', () => {
    expect(clip([0.5, 0.5], [1.5, 1.5])).toEqual({ x: 1, y: 1 })
  })

  it('clips on the first edge crossed when the end lies beyond a corner', () => {
    const r = clip([0.5, 0.5], [3, 1.5])
    expect(r.x).toBe(1)
    expect(r.y).toBeCloseTo(0.7, 9)
  })
})
