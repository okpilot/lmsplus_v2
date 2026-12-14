'use client'

import { type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { NewMark, Pt } from '@/lib/quiz-tools/figure-marks'
import {
  appendPenPoint,
  clipSegment,
  finishMark,
  type NormRect,
  toNormalised,
  toNormalisedUnclamped,
} from '@/lib/quiz-tools/mark-path'
import { isToolTarget } from '../quiz-key-actions'
import { createEraseHandlers } from './erase-handlers'
import {
  type ClientPt,
  type GestureHandlers,
  inside,
  type PointerOptions,
  pointsOf,
  readRect,
  toPt,
} from './stage-pointer'

export type { DraftApi } from './stage-pointer'

type Options = PointerOptions

type Stroke = { id: number; mark: NewMark; rect: NormRect; minStep: number; last: Pt }

/** Screen distance between two pen points, in CSS px. */
const PEN_STEP_PX = 2

function grow(mark: NewMark, p: Pt, minStep: number): NewMark {
  if (mark.kind === 'pen') return { ...mark, points: appendPenPoint(mark.points, p, minStep) }
  if (mark.kind === 'line') return { ...mark, b: clipSegment(mark.a, p) }
  return { ...mark, b: p }
}

function beginStroke(e: PointerEvent<HTMLElement>, o: Options): Stroke | null {
  const rect = readRect(o)
  if (!rect || !inside(e, rect)) return null
  const p = toNormalised({ x: e.clientX, y: e.clientY }, rect)
  if (!p) return null
  const { shape, colour } = o.ink
  if (shape === 'eraser') return null
  const mark: NewMark =
    shape === 'pen' ? { kind: 'pen', colour, points: [p] } : { kind: shape, colour, a: p, b: p }
  const last = { x: e.clientX, y: e.clientY }
  return {
    id: e.pointerId,
    mark,
    rect,
    last,
    minStep: PEN_STEP_PX / Math.max(rect.width, rect.height),
  }
}

/** Re-reads the surface rect once per handler call; the figure may have zoomed since. */
function refreshRect(s: Stroke, o: Options): Stroke {
  const rect = readRect(o)
  if (!rect) return s
  return { ...s, rect, minStep: PEN_STEP_PX / Math.max(rect.width, rect.height) }
}

/** A line keeps the unclamped point so `grow` can clip it along its direction. */
const norm = (e: ClientPt, s: Stroke): Pt | null =>
  s.mark.kind === 'line' ? toNormalisedUnclamped(toPt(e), s.rect) : toNormalised(toPt(e), s.rect)

function extend(s: Stroke, points: ClientPt[]): Stroke {
  let out = s
  for (const ev of points) {
    const p = norm(ev, out)
    if (p) out = { ...out, mark: grow(out.mark, p, out.minStep), last: toPt(ev) }
  }
  return out
}

/** Puts the end of the stroke back under the last pointer position, after a zoom. */
function withLast(s: Stroke): Stroke {
  const p = norm({ clientX: s.last.x, clientY: s.last.y }, s)
  return p ? { ...s, mark: grow(s.mark, p, s.minStep) } : s
}

function finished(s: Stroke, e: ClientPt): NewMark | null {
  const p = norm(e, s)
  return finishMark(p ? grow(s.mark, p, s.minStep) : s.mark)
}

function createDrawHandlers(o: { current: Options }): GestureHandlers & { resync: () => void } {
  let stroke: Stroke | null = null
  let frame = 0

  const paint = () => {
    frame = 0
    if (stroke) stroke = withLast(refreshRect(stroke, o.current))
    o.current.draft.current?.setDraft(stroke?.mark ?? null)
  }
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(paint)
  }
  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
    stroke = null
    o.current.draft.current?.setDraft(null)
  }

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || stroke || isToolTarget(e.target)) return
    const next = beginStroke(e, o.current)
    if (!next) return
    e.currentTarget.setPointerCapture(e.pointerId)
    stroke = next
    schedule()
  }
  /** Bubbles from the stage and the tool windows: another pointer going down ends the stroke. */
  const onAnyPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button === 0 && stroke && stroke.id !== e.pointerId) stop()
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!stroke || stroke.id !== e.pointerId) return
    stroke = extend(refreshRect(stroke, o.current), pointsOf(e))
    schedule()
  }
  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    if (!stroke || stroke.id !== e.pointerId) return
    const done = finished(refreshRect(stroke, o.current), e)
    stop()
    if (done) o.current.onCommit(done)
  }
  const onCancel = (e: PointerEvent<HTMLElement>) => {
    if (stroke && stroke.id === e.pointerId) stop()
  }

  return {
    cancel: stop,
    onAnyPointerDown,
    resync: () => stroke && schedule(),
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onCancel,
      onLostPointerCapture: onCancel,
    },
  }
}

type Handlers = GestureHandlers['handlers']
const HANDLER_KEYS = [
  'onPointerDown',
  'onPointerMove',
  'onPointerUp',
  'onPointerCancel',
  'onLostPointerCapture',
] as const

/** Every handler goes to both gesture kinds; each ignores pointers it does not own. */
function merge(a: Handlers, b: Handlers): Handlers {
  const out = {} as Handlers
  for (const k of HANDLER_KEYS)
    out[k] = (e) => {
      a[k](e)
      b[k](e)
    }
  return out
}

function createHandlers(o: { current: Options }) {
  const draw = createDrawHandlers(o)
  const erase = createEraseHandlers(o)
  return {
    handlers: merge(draw.handlers, erase.handlers),
    onAnyPointerDown: (e: PointerEvent<HTMLElement>) => {
      draw.onAnyPointerDown(e)
      erase.onAnyPointerDown(e)
    },
    cancel: () => {
      draw.cancel()
      erase.cancel()
    },
    resync: draw.resync,
  }
}

/**
 * Stage handlers that draw or erase. The stroke lives in a closure and is painted through
 * `draft` (ref + rAF); React state changes once, at pointerup. Handlers are stable.
 */
export function useDrawPointer(options: Options & { drawing: boolean }) {
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })
  const api = useMemo(() => createHandlers(latest), [])
  useEffect(() => {
    if (!options.drawing) api.cancel()
    return api.cancel
  }, [options.drawing, api])
  return { handlers: api.handlers, onAnyPointerDown: api.onAnyPointerDown, resync: api.resync }
}
