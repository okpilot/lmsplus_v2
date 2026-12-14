import type { Mark, Pt } from './figure-marks'
import { INK_WIDTH } from './ink'

const ELLIPSE_SEGMENTS = 96
/** Least reach of the eraser, in CSS px. */
const MIN_TOLERANCE_PX = 10
/** Extra reach beyond the visible edge of a line, in CSS px. */
const EDGE_SLACK_PX = 4

type Seg = readonly [Pt, Pt]

/** Eraser reach in CSS px at zoom `z`: covers the visible edge of the thick line. */
export function eraseTolerance(z: number): number {
  return Math.max(MIN_TOLERANCE_PX, (INK_WIDTH * z) / 2 + EDGE_SLACK_PX)
}

function ellipseSegs(a: Pt, b: Pt): Seg[] {
  const cx = (a.x + b.x) / 2
  const cy = (a.y + b.y) / 2
  const rx = Math.abs(b.x - a.x) / 2
  const ry = Math.abs(b.y - a.y) / 2
  const at = (i: number): Pt => {
    const t = (2 * Math.PI * i) / ELLIPSE_SEGMENTS
    return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }
  }
  return Array.from({ length: ELLIPSE_SEGMENTS }, (_, i) => [at(i), at(i + 1)] as const)
}

function rectSegs(a: Pt, b: Pt): Seg[] {
  const tl = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }
  const br = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) }
  const tr = { x: br.x, y: tl.y }
  const bl = { x: tl.x, y: br.y }
  return [
    [tl, tr],
    [tr, br],
    [br, bl],
    [bl, tl],
  ]
}

/** The outline of a mark as segments, in `size` px. */
function segments(m: Mark, size: { width: number; height: number }): Seg[] {
  const sc = (p: Pt): Pt => ({ x: p.x * size.width, y: p.y * size.height })
  if (m.kind === 'pen') {
    const pts = m.points.map(sc)
    const first = pts[0]
    if (!first) return []
    if (pts.length === 1) return [[first, first]]
    return pts.slice(1).map((p, i) => [pts[i] as Pt, p] as const)
  }
  const [a, b] = [sc(m.a), sc(m.b)]
  if (m.kind === 'line') return [[a, b]]
  return m.kind === 'rect' ? rectSegs(a, b) : ellipseSegs(a, b)
}

function distToSeg(p: Pt, [a, b]: Seg): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Ids of the marks whose outline lies within `tolPx` of `p` (0..1), in `marks` order. */
// biome-ignore lint/complexity/useMaxParams: four positional arguments are the specified API
export function hitMarks(
  marks: readonly Mark[],
  p: Pt,
  tolPx: number,
  size: { width: number; height: number },
): number[] {
  const q = { x: p.x * size.width, y: p.y * size.height }
  return marks
    .filter((m) => segments(m, size).some((s) => distToSeg(q, s) <= tolPx))
    .map((m) => m.id)
}
