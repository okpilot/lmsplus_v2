import { describe, expect, it } from 'vitest'
import * as figureMarks from './figure-marks'
import {
  addMark,
  clearMarks,
  eraseMarks,
  type FigureMarks,
  MARK_COLOURS,
  MAX_PEN_POINTS,
  type Mark,
  redoMark,
  sanitiseMark,
  undoMark,
} from './figure-marks'
import type { PencilMark } from './tools-state'

const line = (id: number): Mark => ({
  id,
  colour: 'red',
  kind: 'line',
  a: { x: 0.1, y: 0.1 },
  b: { x: 0.2, y: 0.2 },
})

describe('MARK_COLOURS', () => {
  it('lists the four semantic colours in order', () => {
    expect(MARK_COLOURS).toEqual(['red', 'blue', 'green', 'black'])
  })
})

describe('addMark', () => {
  it('creates the figure for a first mark', () => {
    expect(addMark(undefined, line(1))).toEqual({ marks: [line(1)], past: [[]], future: [] })
  })

  it('appends the mark, records the earlier marks as an undo step and clears redo', () => {
    const f: FigureMarks = { marks: [line(1)], past: [], future: [[line(1), line(2)]] }
    expect(addMark(f, line(3))).toEqual({
      marks: [line(1), line(3)],
      past: [[line(1)]],
      future: [],
    })
    expect(f).toEqual({ marks: [line(1)], past: [], future: [[line(1), line(2)]] })
  })
})

describe('undoMark and redoMark', () => {
  it('undo restores the previous marks and redo restores the undone ones', () => {
    const f: FigureMarks = { marks: [line(1), line(2)], past: [[line(1)]], future: [] }
    const undone = undoMark(f)
    expect(undone).toEqual({ marks: [line(1)], past: [], future: [[line(1), line(2)]] })
    expect(redoMark(undone)).toEqual(f)
  })

  it('returns the same reference when there is nothing to undo or redo', () => {
    const empty: FigureMarks = { marks: [], past: [], future: [] }
    expect(undoMark(empty)).toBe(empty)
    expect(redoMark(empty)).toBe(empty)
    expect(undoMark(undefined)).toBe(undefined)
    expect(redoMark(undefined)).toBe(undefined)
  })
})

describe('sanitiseMark', () => {
  it('clamps every coordinate to 0..1', () => {
    const m: Mark = { id: 1, colour: 'blue', kind: 'rect', a: { x: -2, y: 0.5 }, b: { x: 3, y: 9 } }
    expect(sanitiseMark(m)).toEqual({
      id: 1,
      colour: 'blue',
      kind: 'rect',
      a: { x: 0, y: 0.5 },
      b: { x: 1, y: 1 },
    })
  })

  it('clamps pen points', () => {
    const m: Mark = {
      id: 2,
      colour: 'black',
      kind: 'pen',
      points: [
        { x: -1, y: 0.3 },
        { x: 0.4, y: 2 },
      ],
    }
    expect(sanitiseMark(m)).toEqual({
      id: 2,
      colour: 'black',
      kind: 'pen',
      points: [
        { x: 0, y: 0.3 },
        { x: 0.4, y: 1 },
      ],
    })
  })

  it('rejects a mark with a non-finite coordinate', () => {
    expect(
      sanitiseMark({
        id: 1,
        colour: 'red',
        kind: 'line',
        a: { x: Number.NaN, y: 0 },
        b: { x: 1, y: 1 },
      }),
    ).toBe(null)
    expect(
      sanitiseMark({
        id: 1,
        colour: 'red',
        kind: 'pen',
        points: [{ x: 0, y: Number.POSITIVE_INFINITY }],
      }),
    ).toBe(null)
  })

  it('rejects a pen mark with no points', () => {
    expect(sanitiseMark({ id: 1, colour: 'green', kind: 'pen', points: [] })).toBe(null)
  })

  it('drops marks with null points without throwing', () => {
    const bad = [
      { id: 1, colour: 'red', kind: 'pen', points: [null] },
      { id: 1, colour: 'red', kind: 'pen', points: null },
      { ...line(7), a: null },
      { ...line(7), b: null },
    ] as unknown as Parameters<typeof sanitiseMark>[0][]
    for (const m of bad) expect(sanitiseMark(m)).toBe(null)
  })

  it('keeps an in-range mark as given', () => {
    expect(sanitiseMark(line(7))).toEqual(line(7))
  })
})

describe('clamp01', () => {
  it('is exported and limits a number to 0..1', () => {
    const c = figureMarks.clamp01 as (n: number) => number
    expect(typeof c).toBe('function')
    expect([c(-3), c(0.4), c(7)]).toEqual([0, 0.4, 1])
  })
})

describe('pen point cap', () => {
  it('exports a cap of 2000 pen points', () => {
    expect(MAX_PEN_POINTS).toBe(2000)
  })

  it('keeps only the first 2000 points of a 10000-point pen mark', () => {
    const points = Array.from({ length: 10000 }, (_, i) => ({ x: (i % 100) / 100, y: 0.5 }))
    const m = sanitiseMark({ id: 1, colour: 'red', kind: 'pen', points })
    expect(m && m.kind === 'pen' ? m.points : null).toEqual(points.slice(0, 2000))
  })
})

describe('eraseMarks', () => {
  const f: FigureMarks = { marks: [line(1), line(2), line(3)], past: [], future: [[line(1)]] }

  it('removes the ids as one undo step and clears redo', () => {
    expect(eraseMarks(f, [1, 3])).toEqual({
      marks: [line(2)],
      past: [[line(1), line(2), line(3)]],
      future: [],
    })
  })

  it('undo restores the erased marks with the same ids and order', () => {
    const erased = eraseMarks(f, [1, 3])
    expect(undoMark(erased)?.marks).toEqual([line(1), line(2), line(3)])
  })

  it('returns the same reference when no id matches', () => {
    expect(eraseMarks(f, [42])).toBe(f)
    expect(eraseMarks(f, [])).toBe(f)
    expect(eraseMarks(undefined, [1])).toBe(undefined)
  })
})

describe('undo history cap', () => {
  const hist = (n: number) =>
    Array.from({ length: n }, (_, i): Mark[] => (i === 0 ? [] : [line(i)]))
  const full = (): FigureMarks => ({ marks: [line(999)], past: hist(100), future: [] })

  it('keeps only the last 100 undo steps after 150 marks and undoes exactly 100 times', () => {
    let f: FigureMarks | undefined
    for (let i = 1; i <= 150; i++) f = addMark(f, line(i))
    expect(f?.past.length).toBe(100)
    for (let i = 0; i < 100; i++) f = undoMark(f)
    expect(f?.marks).toEqual([line(1), ...Array.from({ length: 49 }, (_, i) => line(i + 2))])
    const stuck = undoMark(f)
    expect(stuck).toBe(f)
  })

  it('drops the oldest step when clearing at 100 undo steps', () => {
    const f = full()
    const c = figureMarks.clearMarks(f)
    expect(c?.past.length).toBe(100)
    expect(c?.past[0]).toEqual(f.past[1])
    expect(c?.past[99]).toEqual(f.marks)
    expect(c?.marks).toEqual([])
  })

  it('drops the oldest step when erasing at 100 undo steps', () => {
    const f = full()
    const e = eraseMarks(f, [999])
    expect(e?.past.length).toBe(100)
    expect(e?.past[0]).toEqual(f.past[1])
    expect(e?.past[99]).toEqual(f.marks)
    expect(e?.marks).toEqual([])
  })
})

describe('mark history on pencil marks', () => {
  const dot = (id: number): PencilMark => ({
    id,
    side: 'wind',
    layer: 'fixed',
    kind: 'dot',
    x: 0.1,
    y: 0.2,
  })

  it('adds, undoes, redoes and clears pencil marks with the same history functions', () => {
    const one = addMark(undefined, dot(1))
    const two = addMark(one, dot(2))
    expect(two.marks.map((m) => m.id)).toEqual([1, 2])
    const undone = undoMark(two)
    expect(undone?.marks.map((m) => m.id)).toEqual([1])
    expect(redoMark(undone)?.marks.map((m) => m.id)).toEqual([1, 2])
    expect(clearMarks(two)?.marks).toEqual([])
  })
})
