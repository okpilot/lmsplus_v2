import {
  clampCentre,
  clampDividers,
  clampTip,
  type DividersGeo,
  dividersFromTips,
  dividersGeometry,
  type Point,
} from '@/lib/quiz-tools/chart-tools'
import { angleAbout, turnBetween } from '@/lib/quiz-tools/flight-computer/fc-gesture'
import type { DividersPose, PlotterPose } from '@/lib/quiz-tools/tools-state'

export type PartName = 'band' | 'centre' | 'turn' | 'tip-a' | 'tip-b' | 'hinge' | 'knob'
export type Placement = Point & { rotation: number }
/** The layer's surface: client position of its top-left corner and size in px. */
export type Frame = { left: number; top: number; w: number; h: number }
export type Ctx = { client: { clientX: number; clientY: number }; frame: Frame }
export type Poses = { plotter: PlotterPose; dividers: DividersPose }

/** A drag in progress: `pose` is what pointerup commits, the rest is what is painted at width `w`. */
export type Live = { w: number } & (
  | { tool: 'plotter'; pose: PlotterPose; at: Placement }
  | { tool: 'dividers'; pose: DividersPose; geo: DividersGeo }
)
export type Track = (c: Ctx) => Live

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const scale = (p: Point, k: number): Point => ({ x: p.x * k, y: p.y * k })
const pointer = (c: Ctx): Point => ({
  x: c.client.clientX - c.frame.left,
  y: c.client.clientY - c.frame.top,
})

/** The pose point as a zero-size client rect, for `angleAbout`. */
function centreOf(c: Ctx, at: Point) {
  return {
    left: c.frame.left + at.x * c.frame.w,
    top: c.frame.top + at.y * c.frame.w,
    width: 0,
    height: 0,
  }
}

/** Rotation that follows the pointer's sweep about the centre; the grab offset is kept. */
function turnTrack(at: Point, rotation: number, start: Ctx): (c: Ctx) => number {
  const from = angleAbout(start.client, centreOf(start, at))
  return (c) => rotation + turnBetween(from, angleAbout(c.client, centreOf(c, at)))
}

function plotterLive(pose: PlotterPose, w: number, at?: Point): Live {
  const place = at ?? { x: pose.x * w, y: pose.y * w }
  return { tool: 'plotter', w, pose, at: { ...place, rotation: pose.rotation } }
}

function dividersLive(pose: DividersPose, w: number, geo?: DividersGeo): Live {
  return { tool: 'dividers', w, pose, geo: geo ?? dividersGeometry(pose, w) }
}

function liveClamped(pose: DividersPose, frame: Frame): Live {
  return dividersLive(clampDividers(pose, frame.h / frame.w), frame.w)
}

/** The same drag at another zoom: positions come from the stored chart-unit pose. */
export function liveAtWidth(live: Live, w: number): Live {
  return live.tool === 'plotter' ? plotterLive(live.pose, w) : dividersLive(live.pose, w)
}

function moveProtractor(p0: PlotterPose, start: Ctx): Track {
  const w0 = start.frame.w
  const grab = sub(pointer(start), scale(p0, w0))
  return (c) => {
    const { w, h } = c.frame
    const at = sub(pointer(c), scale(grab, w / w0))
    const raw = { x: at.x / w, y: at.y / w }
    const centre = clampCentre(raw, h / w)
    const kept = centre.x === raw.x && centre.y === raw.y
    return plotterLive({ ...p0, ...centre }, w, kept ? at : undefined)
  }
}

function turnProtractor(p0: PlotterPose, start: Ctx): Track {
  const rotation = turnTrack(p0, p0.rotation, start)
  return (c) => plotterLive({ ...p0, rotation: rotation(c) }, c.frame.w)
}

function moveTip(part: 'tip-a' | 'tip-b', p0: DividersPose, start: Ctx): Track {
  const [moving, fixed] = part === 'tip-a' ? (['a', 'b'] as const) : (['b', 'a'] as const)
  const g0 = dividersGeometry(p0, start.frame.w)
  const grab = sub(pointer(start), g0[moving])
  let prev = p0
  return (c) => {
    const { w, h } = c.frame
    const k = w / start.frame.w
    const tip = clampTip(sub(pointer(c), grab), { w, h })
    const other = scale(g0[fixed], k)
    const tips = moving === 'a' ? { a: tip, b: other } : { a: other, b: tip }
    const pose = dividersFromTips(tips.a, tips.b, prev, w)
    prev = pose
    return dividersLive(pose, w, { ...dividersGeometry(pose, w), ...tips })
  }
}

function moveHinge(p0: DividersPose, start: Ctx): Track {
  const g0 = dividersGeometry(p0, start.frame.w)
  const grab = sub(pointer(start), g0.hinge)
  const head = sub(g0.hinge, scale(p0, start.frame.w))
  return (c) => {
    const { w } = c.frame
    const mid = sub(sub(pointer(c), grab), head)
    return liveClamped({ ...p0, x: mid.x / w, y: mid.y / w }, c.frame)
  }
}

function turnDividers(p0: DividersPose, start: Ctx): Track {
  const rotation = turnTrack(p0, p0.rotation, start)
  return (c) => liveClamped({ ...p0, rotation: rotation(c) }, c.frame)
}

/** The track a drag that starts on `part` follows; it maps each pointer position to the live pose. */
export function beginDrag(part: PartName, poses: Poses, start: Ctx): Track {
  switch (part) {
    case 'band':
    case 'centre':
      return moveProtractor(poses.plotter, start)
    case 'turn':
      return turnProtractor(poses.plotter, start)
    case 'hinge':
      return moveHinge(poses.dividers, start)
    case 'knob':
      return turnDividers(poses.dividers, start)
    default:
      return moveTip(part, poses.dividers, start)
  }
}
