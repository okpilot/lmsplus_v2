import type { PointerEvent } from 'react'
import { MAX_PEN_POINTS } from '@/lib/quiz-tools/figure-marks'
import {
  MIN_LINE,
  PEN_STEP_PX,
  pathD,
  rotateStyle,
  toFraction,
} from '@/lib/quiz-tools/flight-computer/fc-gesture'
import { discAt, isDraggable, toDiscFrame } from '@/lib/quiz-tools/flight-computer/hit-test'
import type { FcDisc, NewPencilMark } from '@/lib/quiz-tools/tools-state'
import { coalesced, type FacePointerOptions, type Gesture } from './fc-pointer-types'

type Pair = [number, number]
type Stroke = {
  id: number
  line: boolean
  layer: FcDisc | 'fixed'
  rotation: number
  pts: Pair[]
  step: number
}

const draftEl = (face: HTMLElement | null) => face?.querySelector<SVGElement>('[data-fc-draft]')

function markOf(s: Stroke, side: NewPencilMark['side']): NewPencilMark | null {
  const [a, b] = [s.pts[0], s.pts.at(-1)]
  if (!a || !b) return null
  if (s.line) {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < MIN_LINE) return null
    return { kind: 'line', side, layer: s.layer, x1: a[0], y1: a[1], x2: b[0], y2: b[1] }
  }
  if (s.pts.length === 1) return { kind: 'dot', side, layer: s.layer, x: a[0], y: a[1] }
  return { kind: 'path', side, layer: s.layer, pts: s.pts }
}

function grow(s: Stroke, p: Pair) {
  if (s.line) {
    s.pts[1] = p
    return
  }
  const last = s.pts.at(-1)
  if (s.pts.length >= MAX_PEN_POINTS) return
  if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= s.step) s.pts.push(p)
}

/** The client point in the stroke's disc frame; null for an empty face. */
function point(
  o: FacePointerOptions,
  p: { clientX: number; clientY: number },
  s: Stroke,
): Pair | null {
  const rect = o.faceRef.current?.getBoundingClientRect()
  const at = rect && toFraction(p, rect)
  if (!at) return null
  const d = toDiscFrame(at.x, at.y, s.rotation)
  return [d.x, d.y]
}

/** A stroke on the disc under the pointer, or on the fixed face; null for an empty face. */
function beginStroke(e: PointerEvent<HTMLElement>, o: FacePointerOptions): Stroke | null {
  const rect = o.faceRef.current?.getBoundingClientRect()
  const at = rect && toFraction(e, rect)
  if (!rect || !at) return null
  const hit = discAt(o.side, at, o.rotations)
  const layer = hit && isDraggable(hit) ? (hit as FcDisc) : 'fixed'
  const rotation = layer === 'fixed' ? 0 : (o.rotations[layer] ?? 0)
  const line = o.mode === 'line'
  return { id: e.pointerId, line, layer, rotation, pts: [], step: PEN_STEP_PX / rect.width }
}

/**
 * Pencil and straight line. Points live in a ref; the draft path is painted per frame; the
 * reducer gets one `onMark` on pointerup. A second pointer, a cancel or a lost capture drop it.
 */
export function createPencilGesture(o: { current: FacePointerOptions }): Gesture {
  let stroke: Stroke | null = null
  let frame = 0

  const paint = () => {
    frame = 0
    const el = draftEl(o.current.faceRef.current)
    if (!el || !stroke) return
    const svg = el.closest('svg')
    if (svg) svg.style.transform = rotateStyle(stroke.rotation) ?? ''
    el.setAttribute('d', pathD(stroke.pts))
  }
  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
    stroke = null
    draftEl(o.current.faceRef.current)?.setAttribute('d', '')
  }
  const onDown = (e: PointerEvent<HTMLElement>) => {
    const { mode } = o.current
    if (e.button !== 0 || (mode !== 'path' && mode !== 'line')) return
    if (stroke) return stop()
    const s = beginStroke(e, o.current)
    const first = s && point(o.current, e, s)
    if (!s || !first) return
    s.pts.push(first)
    stroke = s
    e.currentTarget.setPointerCapture(e.pointerId)
    frame = requestAnimationFrame(paint)
  }
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const s = stroke
    if (!s || s.id !== e.pointerId) return
    for (const c of coalesced(e)) {
      const p = point(o.current, c, s)
      if (p) grow(s, p)
    }
    if (frame === 0) frame = requestAnimationFrame(paint)
  }
  const onUp = (e: PointerEvent<HTMLElement>) => {
    const s = stroke
    if (!s || s.id !== e.pointerId) return
    const end = point(o.current, e, s)
    if (end) grow(s, end)
    const mark = markOf(s, o.current.side)
    stop()
    if (mark) o.current.onMark(mark)
  }
  const onCancel = (e: PointerEvent<HTMLElement>) => {
    if (stroke && stroke.id === e.pointerId) stop()
  }
  return { cancel: stop, onDown, onMove, onUp, onCancel }
}
