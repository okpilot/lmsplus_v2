import {
  ARC_RADIUS,
  type DividersGeo,
  NEEDLE_LENGTH,
  type Point,
} from '@/lib/quiz-tools/chart-tools'
import type { Placement } from './chart-tool-drag'

type Line = { x1: number; y1: number; x2: number; y2: number }
type Dot = { cx: number; cy: number }
type Attrs = Readonly<Record<string, number | string>>

/** Attributes of every moving part of the dividers, by `data-part` name. One source for the JSX and the painter. */
export type DividersParts = {
  'leg-a': Line
  'leg-b': Line
  'needle-a': Line
  'needle-b': Line
  stem: Line
  arc: { d: string }
  'tip-a': Dot
  'tip-b': Dot
  hinge: Dot
  knob: Dot
}

const dot = (p: Point): Dot => ({ cx: p.x, cy: p.y })
const line = (a: Point, b: Point): Line => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y })

/** A short needle at the tip, along the leg. */
function needle(tip: Point, hinge: Point): Line {
  const len = Math.hypot(hinge.x - tip.x, hinge.y - tip.y)
  const t = len === 0 ? 0 : NEEDLE_LENGTH / len
  return line({ x: tip.x + (hinge.x - tip.x) * t, y: tip.y + (hinge.y - tip.y) * t }, tip)
}

/** Arc about the hinge, beyond the knob. */
function turnArc(hinge: Point, knob: Point): string {
  const axis = Math.atan2(knob.y - hinge.y, knob.x - hinge.x)
  const at = (turn: number) =>
    `${hinge.x + ARC_RADIUS * Math.cos(axis + turn)} ${hinge.y + ARC_RADIUS * Math.sin(axis + turn)}`
  return `M${at(-Math.PI / 6)} A${ARC_RADIUS} ${ARC_RADIUS} 0 0 1 ${at(Math.PI / 6)}`
}

export function dividersParts(g: DividersGeo): DividersParts {
  return {
    'leg-a': line(g.hinge, g.a),
    'leg-b': line(g.hinge, g.b),
    'needle-a': needle(g.a, g.hinge),
    'needle-b': needle(g.b, g.hinge),
    stem: line(g.hinge, g.knob),
    arc: { d: turnArc(g.hinge, g.knob) },
    'tip-a': dot(g.a),
    'tip-b': dot(g.b),
    hinge: dot(g.hinge),
    knob: dot(g.knob),
  }
}

/** Writes the geometry straight to the parts of one dividers group (no render). */
export function paintDividers(root: Element, geo: DividersGeo) {
  const parts: Readonly<Record<string, Attrs | undefined>> = dividersParts(geo)
  for (const el of root.querySelectorAll('[data-part]')) {
    const attrs = parts[el.getAttribute('data-part') ?? '']
    if (!attrs) continue
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value))
  }
}

export const placementTransform = (p: Placement): string =>
  `translate(${p.x} ${p.y}) rotate(${p.rotation})`
