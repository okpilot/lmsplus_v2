import { describe, expect, it } from 'vitest'
import type { Mark } from '@/lib/quiz-tools/figure-marks'
import { beginErase, erasedIds, extendErase } from './erase-stroke'

const rect = { left: 0, top: 0, width: 800, height: 400 }
const base = { w: 800, h: 400 }
const px = (x: number, y: number) => ({ x: x / 800, y: y / 400 })
const line = (id: number, a: [number, number], b: [number, number]): Mark => ({
  id,
  colour: 'red',
  kind: 'line',
  a: px(...a),
  b: px(...b),
})
const start = (marks: Mark[], x: number, y: number) =>
  beginErase({ id: 1, client: { x, y }, rect, marks, base })
const move = (s: ReturnType<typeof start>, x: number, y: number) =>
  extendErase({ s, to: { x, y }, rect, base })

describe('erase gesture', () => {
  it('erases the topmost mark under a tap', () => {
    const s = start([line(1, [100, 100], [300, 100]), line(2, [100, 100], [300, 100])], 200, 100)
    expect(erasedIds(s)).toEqual([2])
  })

  it('erases nothing for a tap on empty space', () => {
    expect(erasedIds(start([line(1, [100, 100], [300, 100])], 200, 300))).toEqual([])
  })

  it('still treats a movement under 4 px as a tap', () => {
    const s = move(start([line(1, [100, 100], [300, 100])], 200, 100), 202, 100)
    expect(s.dragging).toBe(false)
    expect(erasedIds(s)).toEqual([1])
  })

  it('erases every mark crossed by a drag, including those between pointer samples', () => {
    const marks = [line(1, [100, 50], [100, 150]), line(2, [500, 50], [500, 150])]
    const s = move(start(marks, 20, 100), 600, 100)
    expect(s.dragging).toBe(true)
    expect([...erasedIds(s)].sort()).toEqual([1, 2])
  })

  it('erases the mark under the start point once the gesture becomes a drag', () => {
    const s = move(start([line(1, [100, 100], [300, 100])], 200, 100), 200, 300)
    expect(erasedIds(s)).toEqual([1])
  })

  it('keeps marks touched earlier in the drag after the pointer moves on', () => {
    let s = start([line(1, [100, 50], [100, 150])], 20, 100)
    s = move(s, 120, 100)
    s = move(s, 700, 300)
    expect(erasedIds(s)).toEqual([1])
  })

  describe('drag past the figure edge', () => {
    const edge = [line(1, [792, 160], [792, 240])]

    it('erases nothing when the pointer stays far outside the figure', () => {
      let s = start(edge, 400, 390)
      s = move(s, 400, 600)
      s = move(s, 1000, 600)
      s = move(s, 1000, 200)
      expect(s.dragging).toBe(true)
      expect(erasedIds(s)).toEqual([])
    })

    it('still erases a mark the pointer passes 9 px outside the figure edge', () => {
      let s = start(edge, 400, 390)
      s = move(s, 400, 600)
      s = move(s, 801, 600)
      s = move(s, 801, 200)
      expect(erasedIds(s)).toEqual([1])
    })
  })
})
