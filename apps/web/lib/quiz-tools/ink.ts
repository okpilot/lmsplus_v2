import type { MarkColour, MarkKind } from './figure-marks'

/** Ink colours are CSS variables (`--ink-*`), constant in both themes. */
export const INK_COLOURS: Record<MarkColour, string> = {
  red: 'var(--ink-red)',
  blue: 'var(--ink-blue)',
  green: 'var(--ink-green)',
  black: 'var(--ink-black)',
}

export const INK_HALO = 'var(--ink-halo)'

export const INK_LABEL: Record<MarkColour, string> = {
  red: 'Red',
  blue: 'Blue',
  green: 'Green',
  black: 'Black',
}

export const SHAPES: readonly MarkKind[] = ['pen', 'line', 'rect', 'ellipse']

export const SHAPE_LABEL: Record<MarkKind, string> = {
  pen: 'Pen',
  line: 'Line',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
}

/** Stroke widths in screen px (`non-scaling-stroke`). Named here so the numbers live in one file. */
export const INK_WIDTH = 3
export const HALO_WIDTH = 6
