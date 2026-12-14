import { describe, expect, it } from 'vitest'
import type { Mark } from './figure-marks'
import { hitMarks } from './mark-hit'

const size = { width: 800, height: 400 }
const TOL = 10
const px = (x: number, y: number) => ({ x: x / size.width, y: y / size.height })
const hit = (marks: Mark[], x: number, y: number, tol = TOL) =>
  hitMarks({ marks, p: px(x, y), tolPx: tol, size })

const pen = (id: number, pts: Array<[number, number]>): Mark => ({
  id,
  colour: 'red',
  kind: 'pen',
  points: pts.map(([x, y]) => px(x, y)),
})
const shape = (
  id: number,
  kind: 'line' | 'rect' | 'ellipse',
  a: [number, number],
  b: [number, number],
): Mark => ({ id, colour: 'blue', kind, a: px(...a), b: px(...b) })

describe('hitMarks', () => {
  it('hits a pen stroke within the tolerance and misses beyond it', () => {
    const m = pen(1, [
      [100, 200],
      [300, 200],
      [300, 300],
    ])
    expect(hit([m], 200, 209)).toEqual([1])
    expect(hit([m], 200, 211)).toEqual([])
    expect(hit([m], 309, 250)).toEqual([1])
  })

  it('hits a line within the tolerance of its segment and misses past its end', () => {
    const m = shape(1, 'line', [100, 100], [300, 100])
    expect(hit([m], 200, 91)).toEqual([1])
    expect(hit([m], 200, 111)).toEqual([])
    expect(hit([m], 311, 100)).toEqual([])
  })

  it('hits a zero-length pen mark near its point', () => {
    const m = pen(1, [[400, 200]])
    expect(hit([m], 400, 209)).toEqual([1])
    expect(hit([m], 400, 220)).toEqual([])
  })

  it('hits a rectangle on its outline but not at its centre', () => {
    const m = shape(1, 'rect', [200, 100], [600, 300])
    expect(hit([m], 200, 200)).toEqual([1])
    expect(hit([m], 400, 305)).toEqual([1])
    expect(hit([m], 400, 200)).toEqual([])
  })

  it('treats a rectangle dragged right-to-left and bottom-to-top as the same outline', () => {
    const m = shape(1, 'rect', [600, 300], [200, 100])
    expect(hit([m], 200, 200)).toEqual([1])
    expect(hit([m], 400, 200)).toEqual([])
  })

  it('hits an ellipse on its outline but not at its centre', () => {
    const m = shape(1, 'ellipse', [200, 100], [600, 300])
    expect(hit([m], 600, 200)).toEqual([1])
    expect(hit([m], 400, 100)).toEqual([1])
    expect(hit([m], 400, 200)).toEqual([])
  })

  it('returns every overlapping id in mark order', () => {
    const a = shape(7, 'line', [100, 100], [300, 300])
    const b = shape(3, 'line', [100, 300], [300, 100])
    const far = shape(9, 'line', [500, 50], [700, 50])
    expect(hit([a, far, b], 200, 200)).toEqual([7, 3])
  })

  it('measures the tolerance in pixels on both axes of a 2:1 figure', () => {
    const v = shape(1, 'line', [400, 50], [400, 350])
    const h = shape(2, 'line', [100, 200], [700, 200])
    expect(hit([v], 409, 200)).toEqual([1])
    expect(hit([v], 411, 200)).toEqual([])
    expect(hit([h], 300, 209)).toEqual([2])
    expect(hit([h], 300, 211)).toEqual([])
  })

  it('reaches the visible edge of a thick line with a larger tolerance', () => {
    const m = shape(1, 'line', [100, 100], [300, 100])
    expect(hit([m], 200, 115, 10)).toEqual([])
    expect(hit([m], 200, 115, 16)).toEqual([1])
  })
})
