import { describe, expect, it } from 'vitest'
import { MARK_COLOURS } from './figure-marks'
import { HALO_WIDTH, INK_COLOURS, INK_LABEL, INK_WIDTH, SHAPE_LABEL, SHAPES } from './ink'

describe('ink', () => {
  it.each(MARK_COLOURS)('gives %s an ink variable and a label', (c) => {
    expect(INK_COLOURS[c]).toBe(`var(--ink-${c})`)
    expect(INK_LABEL[c]).toBe(c[0]?.toUpperCase() + c.slice(1))
  })

  it('lists the four shapes with a label each', () => {
    expect([...SHAPES]).toEqual(['pen', 'line', 'rect', 'ellipse'])
    expect(SHAPES.map((s) => SHAPE_LABEL[s])).toEqual(['Pen', 'Line', 'Rectangle', 'Ellipse'])
  })

  it('draws the halo wider than the ink', () => {
    expect(INK_WIDTH).toBe(3)
    expect(HALO_WIDTH).toBe(6)
  })
})
