import type { Size } from '@/lib/quiz-tools/clamp'
import type { Mark, Pt } from '@/lib/quiz-tools/figure-marks'
import { eraseTolerance, hitMarks } from '@/lib/quiz-tools/mark-hit'
import { type NormRect, toNormalisedUnclamped } from '@/lib/quiz-tools/mark-path'

/** Total movement under this many CSS px is a tap. */
const TAP_PX = 4

/** An erase gesture: client points, the marks it started on and the ids it has touched. */
export type EraseStroke = {
  id: number
  marks: readonly Mark[]
  rect: NormRect
  tolPx: number
  start: Pt
  last: Pt
  /** Where the next sweep segment starts; undefined after the rect changed. */
  sweepFrom: Pt | undefined
  dragging: boolean
  touched: number[]
  tapHit: number | undefined
}

const tolFor = (rect: NormRect, base: Size): number =>
  eraseTolerance(base.w > 0 ? rect.width / base.w : 1)

function hitsAt(s: EraseStroke, client: Pt): number[] {
  const p = toNormalisedUnclamped(client, s.rect)
  return p ? hitMarks({ marks: s.marks, p, tolPx: s.tolPx, size: s.rect }) : []
}

export function beginErase(a: {
  id: number
  client: Pt
  rect: NormRect
  marks: readonly Mark[]
  base: Size
}): EraseStroke {
  const { id, client, rect, marks, base } = a
  const s: EraseStroke = {
    id,
    marks,
    rect,
    tolPx: tolFor(rect, base),
    start: client,
    last: client,
    sweepFrom: client,
    dragging: false,
    touched: [],
    tapHit: undefined,
  }
  return { ...s, tapHit: hitsAt(s, client).at(-1) }
}

/** Points from `a` to `b` at most `step` px apart, `a` included. */
function sample(a: Pt, b: Pt, step: number): Pt[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step))
  return Array.from({ length: n + 1 }, (_, i) => ({
    x: a.x + ((b.x - a.x) * i) / n,
    y: a.y + ((b.y - a.y) * i) / n,
  }))
}

/** Moves the gesture to `to`; once it is a drag, every mark along the way is touched. */
export function extendErase(a: {
  s: EraseStroke
  to: Pt
  rect: NormRect
  base: Size
}): EraseStroke {
  const { to, rect, base } = a
  const moved = ['left', 'top', 'width', 'height'].some(
    (k) => rect[k as keyof NormRect] !== a.s.rect[k as keyof NormRect],
  )
  const s = { ...a.s, rect, tolPx: tolFor(rect, base) }
  const anchor = moved ? undefined : s.sweepFrom
  const dragging = s.dragging || Math.hypot(to.x - s.start.x, to.y - s.start.y) >= TAP_PX
  if (!dragging) return { ...s, last: to, sweepFrom: anchor }
  const touched = new Set(s.touched)
  for (const q of anchor ? sample(anchor, to, s.tolPx / 2) : [to])
    for (const id of hitsAt(s, q)) touched.add(id)
  return { ...s, dragging, last: to, sweepFrom: to, touched: [...touched] }
}

/** Ids to erase at pointerup: every touched mark after a drag, the topmost one under a tap. */
export function erasedIds(s: EraseStroke): number[] {
  if (s.dragging) return s.touched
  return s.tapHit === undefined ? [] : [s.tapHit]
}
