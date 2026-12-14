import type { Pt } from '../figure-marks'

/** Screen distance between two pencil points, in CSS px. */
export const PEN_STEP_PX = 2
/** A straight line shorter than this (face fraction) is a stray click. */
export const MIN_LINE = 0.004

export type Rect = { left: number; top: number; width: number; height: number }

/** Client point to a fraction of `rect`; null for an empty rect. */
export function toFraction(p: { clientX: number; clientY: number }, r: Rect): Pt | null {
  if (r.width <= 0 || r.height <= 0) return null
  return { x: (p.clientX - r.left) / r.width, y: (p.clientY - r.top) / r.height }
}

/** Pointer angle about the centre of `rect`, degrees, clockwise on screen. */
export function angleAbout(p: { clientX: number; clientY: number }, r: Rect): number {
  const dy = p.clientY - (r.top + r.height / 2)
  const dx = p.clientX - (r.left + r.width / 2)
  return (Math.atan2(dy, dx) * 180) / Math.PI
}

/** Smallest signed turn from angle `a` to angle `b`, degrees. */
export function turnBetween(a: number, b: number): number {
  const d = (b - a) % 360
  if (d > 180) return d - 360
  if (d < -180) return d + 360
  return d
}

/** CSS `transform` of a disc turned by `deg`; undefined when it is not turned. */
export const rotateStyle = (deg: number): string | undefined =>
  deg === 0 ? undefined : `rotate(${deg}deg)`

/** SVG path `d` of a pencil stroke in the disc frame; empty for no points. */
export function pathD(pts: readonly (readonly [number, number])[]): string {
  const first = pts[0]
  if (!first) return ''
  const [fx, fy] = first
  const tail = pts.length === 1 ? [`L${fx} ${fy}`] : pts.slice(1).map(([x, y]) => `L${x} ${y}`)
  return `M${fx} ${fy} ${tail.join(' ')}`
}
