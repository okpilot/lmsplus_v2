import { describe, expect, it } from 'vitest'
import { MARK_COLOURS } from './figure-marks'
import * as ink from './ink'
import { INK_COLOURS, INK_LABEL, INK_WIDTH, SHAPE_LABEL, SHAPES } from './ink'

describe('ink', () => {
  it.each(MARK_COLOURS)('gives %s an ink variable and a label', (c) => {
    expect(INK_COLOURS[c]).toBe(`var(--ink-${c})`)
    expect(INK_LABEL[c]).toBe(c[0]?.toUpperCase() + c.slice(1))
  })

  it('lists the four shapes and the eraser with a label each', () => {
    expect([...SHAPES]).toEqual(['pen', 'line', 'rect', 'ellipse', 'eraser'])
    expect(SHAPES.map((s) => SHAPE_LABEL[s])).toEqual([
      'Pen',
      'Line',
      'Rectangle',
      'Ellipse',
      'Eraser',
    ])
  })

  it('draws ink 3 px wide and exports no halo', () => {
    expect(INK_WIDTH).toBe(3)
    expect(Object.keys(ink).filter((k) => /halo/i.test(k))).toEqual([])
  })
})

describe('pencil ink', () => {
  it('uses the constant magenta ink variable', () => {
    expect(ink.PENCIL_COLOUR).toBe('var(--ink-magenta)')
  })

  it('has a named width that is a positive number', () => {
    expect(ink.PENCIL_WIDTH).toBeGreaterThan(0)
  })
})
