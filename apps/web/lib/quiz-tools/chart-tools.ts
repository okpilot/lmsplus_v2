import type { Size } from './clamp'
import type { DividersPose, PlotterPose } from './tools-state'

/** Protractor edge as a share of the image width. */
export const PROTRACTOR_UNITS = 0.32
/** Frosted band as a share of the protractor edge (12 mm of 128 mm). */
export const PROTRACTOR_BAND = 12 / 128
/** Dividers head height above the tip midpoint, screen px at any zoom. */
export const HEAD_HEIGHT = 60
/** Knob distance beyond the head. */
export const KNOB_GAP = 30
/** Protractor turn handle distance beyond the edge. */
export const HANDLE_GAP = 26
export const HANDLE_RADIUS = 13
export const TIP_HIT_RADIUS = 20
/** Cursor over the turn handles; hotspot at the image centre. */
export const ROTATE_CURSOR = "url('/quiz-tools/rotate-cursor.svg') 12 12, grab"
export const CENTRE_HIT_RADIUS = 20
/** Tips closer than this keep the previous rotation. */
export const MIN_SPREAD_PX = 8
/** Largest stored position and spread, in image widths. */
export const POSE_BOUND = 10

export const LEG_WIDTH = 5
export const LEG_EDGE_WIDTH = 7
export const NEEDLE_WIDTH = 2
export const NEEDLE_LENGTH = 16
export const HANDLE_STROKE = 2
export const STEM_WIDTH = 3
export const ARC_WIDTH = 2
export const ARC_RADIUS = KNOB_GAP + HANDLE_RADIUS + 6
export const HANDLE_FONT = 15
export const SHADOW_OFFSET = { x: 2, y: 3 } as const
/** Soft shadow of the dividers: ink-black at a third of its strength. */
export const SHADOW_FILTER =
  'drop-shadow(2px 3px 2px color-mix(in oklab, var(--ink-black) 35%, transparent))'

export type Point = { x: number; y: number }
export type DividersGeo = { a: Point; b: Point; hinge: Point; knob: Point }

const RAD = Math.PI / 180

/** Degrees folded into [0, 360). */
export const normaliseDegrees = (deg: number): number => ((deg % 360) + 360) % 360

const inBound = (n: number): boolean => Number.isFinite(n) && Math.abs(n) <= POSE_BOUND

/** The pose with its rotation folded, or undefined for a non-finite or out-of-bound value. */
export function normalisePlotter(p: PlotterPose): PlotterPose | undefined {
  if (!inBound(p.x) || !inBound(p.y) || !Number.isFinite(p.rotation)) return undefined
  return { x: p.x, y: p.y, rotation: normaliseDegrees(p.rotation) }
}

export function normaliseDividers(p: DividersPose): DividersPose | undefined {
  const { x, y, spread } = p
  if (!inBound(x) || !inBound(y) || !inBound(spread) || spread < 0) return undefined
  if (!Number.isFinite(p.rotation)) return undefined
  return { x, y, spread, rotation: normaliseDegrees(p.rotation) }
}

/** Default placements as fractions of the image; `aspect` is image height over width. */
export const DEFAULT_PROTRACTOR = (aspect: number): PlotterPose => ({
  x: 0.4,
  y: 0.5 * aspect,
  rotation: 0,
})
export const DEFAULT_DIVIDERS = (aspect: number): DividersPose => ({
  x: 0.6,
  y: 0.55 * aspect,
  rotation: 0,
  spread: 0.16,
})

/** Tips, hinge and knob in surface px for an image `w` px wide. */
export function dividersGeometry(pose: DividersPose, w: number): DividersGeo {
  const r = pose.rotation * RAD
  const [c, s] = [Math.cos(r), Math.sin(r)]
  const mid = { x: pose.x * w, y: pose.y * w }
  const half = (pose.spread * w) / 2
  const hinge = { x: mid.x + s * HEAD_HEIGHT, y: mid.y - c * HEAD_HEIGHT }
  return {
    a: { x: mid.x - c * half, y: mid.y - s * half },
    b: { x: mid.x + c * half, y: mid.y + s * half },
    hinge,
    knob: { x: hinge.x + s * KNOB_GAP, y: hinge.y - c * KNOB_GAP },
  }
}

const turnBetweenDeg = (from: number, to: number): number => {
  const d = Math.abs(normaliseDegrees(to - from))
  return d > 180 ? 360 - d : d
}

/** Pose from two tips in surface px; the legs are identical, so rotation is the line angle or its opposite, whichever is nearer `prev` (a flip only when more than 90 degrees away). Kept when the tips nearly touch. */
// biome-ignore lint/complexity/useMaxParams: positional (a, b, prev, w) is the API the tests pin
export function dividersFromTips(a: Point, b: Point, prev: DividersPose, w: number): DividersPose {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const dist = Math.hypot(dx, dy)
  const theta = normaliseDegrees(Math.atan2(dy, dx) / RAD)
  const near = turnBetweenDeg(theta, prev.rotation) <= 90
  const rotation =
    dist < MIN_SPREAD_PX ? prev.rotation : near ? theta : normaliseDegrees(theta + 180)
  return { x: (a.x + b.x) / 2 / w, y: (a.y + b.y) / 2 / w, rotation, spread: dist / w }
}

const within = (n: number, hi: number): number => Math.min(hi, Math.max(0, n))

/** A centre in image widths pulled back inside the figure; `aspect` is height over width. */
export function clampCentre(p: Point, aspect: number): Point {
  return { x: within(p.x, 1), y: within(p.y, aspect) }
}

/** A tip in surface px pulled back inside the figure. */
export function clampTip(p: Point, size: Size): Point {
  return { x: within(p.x, size.w), y: within(p.y, size.h) }
}

const EDGE_TOLERANCE = 1e-9

/** Both tips of a pose (image widths) inside the figure, within a rounding tolerance. */
export function dividersInside(pose: DividersPose, aspect: number): boolean {
  const { a, b } = dividersGeometry(pose, 1)
  const ok = (p: Point) =>
    p.x >= -EDGE_TOLERANCE &&
    p.x <= 1 + EDGE_TOLERANCE &&
    p.y >= -EDGE_TOLERANCE &&
    p.y <= aspect + EDGE_TOLERANCE
  return ok(a) && ok(b)
}

const fitMid = (mid: number, half: number, extent: number): number =>
  2 * half > extent ? extent / 2 : Math.min(extent - half, Math.max(half, mid))

/** The pose moved so both tips lie inside the figure; rotation is kept, spread is capped to fit. `aspect` is height over width. */
export function clampDividers(pose: DividersPose, aspect: number): DividersPose {
  if (dividersInside(pose, aspect)) return pose
  const r = pose.rotation * RAD
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  const maxSpread = Math.min(c > 0 ? 1 / c : Infinity, s > 0 ? aspect / s : Infinity)
  const spread = Math.min(pose.spread, maxSpread)
  const half = spread / 2
  return {
    ...pose,
    spread,
    x: fitMid(pose.x, c * half, 1),
    y: fitMid(pose.y, s * half, aspect),
  }
}
