import type { MarkColour, MarkKind } from './figure-marks'

/** Ink colours are CSS variables (`--ink-*`), constant in both themes. */
export const INK_COLOURS: Record<MarkColour, string> = {
  red: 'var(--ink-red)',
  blue: 'var(--ink-blue)',
  green: 'var(--ink-green)',
  black: 'var(--ink-black)',
}

export const INK_LABEL: Record<MarkColour, string> = {
  red: 'Red',
  blue: 'Blue',
  green: 'Green',
  black: 'Black',
}

/** A mark shape, or the eraser that removes whole marks. */
export type ToolChoice = MarkKind | 'eraser'

export const SHAPES: readonly ToolChoice[] = ['pen', 'line', 'rect', 'ellipse', 'eraser']

export const SHAPE_LABEL: Record<ToolChoice, string> = {
  pen: 'Pen',
  line: 'Line',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  eraser: 'Eraser',
}

/** Stroke width in base px: on screen it is this times the zoom, like pen on paper. */
export const INK_WIDTH = 3

/** Flight computer pencil: constant magenta, in face units (about 2 px at the 320 px face). */
export const PENCIL_COLOUR = 'var(--ink-magenta)'
export const PENCIL_WIDTH = 0.006
