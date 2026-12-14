import type { Size } from './clamp'
import { clamp01, MAX_PEN_POINTS, type NewMark, type Pt } from './figure-marks'

/** A shape smaller than this (normalised) in both axes is a stray click. */
export const MIN_SHAPE_SIZE = 0.003

const num = (n: number): string => String(Number(n.toFixed(5)))
const at = (p: Pt): string => `${num(p.x)} ${num(p.y)}`

function ellipseD(a: Pt, b: Pt): string {
  const cx = (a.x + b.x) / 2
  const cy = (a.y + b.y) / 2
  const rx = Math.abs(b.x - a.x) / 2
  const ry = Math.abs(b.y - a.y) / 2
  const arc = `A ${num(rx)} ${num(ry)} 0 1 0`
  return `M ${num(cx - rx)} ${num(cy)} ${arc} ${num(cx + rx)} ${num(cy)} ${arc} ${num(cx - rx)} ${num(cy)}Z`
}

/** SVG path `d` for a mark, in the figure's base-pixel box (`size`). */
export function markPathD(m: NewMark, size: Size): string {
  const sc = (p: Pt): Pt => ({ x: p.x * size.w, y: p.y * size.h })
  switch (m.kind) {
    case 'pen':
      return m.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${at(sc(p))}`).join(' ')
    case 'line':
      return `M${at(sc(m.a))} L${at(sc(m.b))}`
    case 'rect': {
      const [a, b] = [sc(m.a), sc(m.b)]
      return `M${at(a)} H${num(b.x)} V${num(b.y)} H${num(a.x)} Z`
    }
    case 'ellipse':
      return ellipseD(sc(m.a), sc(m.b))
  }
}

export interface NormRect {
  left: number
  top: number
  width: number
  height: number
}

/** Client point as a fraction of `rect`, not clamped: outside the rect it is below 0 or above 1. */
export function toNormalisedUnclamped(client: Pt, rect: NormRect): Pt | null {
  if (rect.width <= 0 || rect.height <= 0) return null
  return {
    x: (client.x - rect.left) / rect.width,
    y: (client.y - rect.top) / rect.height,
  }
}

/** Client point to 0..1 of `rect`, clamped. A zero-size rect has no coordinates. */
export function toNormalised(client: Pt, rect: NormRect): Pt | null {
  const p = toNormalisedUnclamped(client, rect)
  return p && { x: clamp01(p.x), y: clamp01(p.y) }
}

/** Adds `p` unless it is within `minStep` (normalised) of the last point or the cap is reached. */
export function appendPenPoint(points: Pt[], p: Pt, minStep: number): Pt[] {
  if (points.length >= MAX_PEN_POINTS) return points
  const last = points.at(-1)
  if (last && Math.hypot(p.x - last.x, p.y - last.y) < minStep) return points
  return [...points, p]
}

/** The mark to store for a finished stroke, or null when it is empty or too small. */
export function finishMark(draft: NewMark): NewMark | null {
  if (draft.kind === 'pen') {
    const first = draft.points[0]
    if (!first) return null
    const points = draft.points.length === 1 ? [first, first] : draft.points
    return { ...draft, points: points.slice(0, MAX_PEN_POINTS) }
  }
  if (
    draft.kind === 'ellipse' &&
    (Math.abs(draft.b.x - draft.a.x) < MIN_SHAPE_SIZE ||
      Math.abs(draft.b.y - draft.a.y) < MIN_SHAPE_SIZE)
  )
    return null
  const small =
    Math.abs(draft.b.x - draft.a.x) < MIN_SHAPE_SIZE &&
    Math.abs(draft.b.y - draft.a.y) < MIN_SHAPE_SIZE
  return small ? null : draft
}
