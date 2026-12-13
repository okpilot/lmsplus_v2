import { clampWindowPos, type Size } from './clamp'
import type { Pt } from './figure-marks'

type Rect = { left: number; right: number; top: number; bottom: number }

const EDGE_INSET = 16

/**
 * Left of the question column, mirroring the column-to-rail gap, top-aligned with the column.
 * When that does not fit: the bottom-right corner, inset like the rail from the viewport edge.
 */
export function defaultWindowPos(a: { column: Rect; rail: Rect; viewport: Size; size: Size }): Pt {
  const { column, rail, viewport, size } = a
  const inset = rail.right < viewport.w ? viewport.w - rail.right : EDGE_INSET
  if (rail.left > column.right) {
    const x = column.left - (rail.left - column.right) - size.w
    if (x >= inset) return clampWindowPos({ pos: { x, y: column.top }, size, viewport })
  }
  return clampWindowPos({
    pos: { x: viewport.w - inset - size.w, y: viewport.h - inset - size.h },
    size,
    viewport,
  })
}
