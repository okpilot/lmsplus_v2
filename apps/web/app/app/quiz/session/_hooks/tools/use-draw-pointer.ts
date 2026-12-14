'use client'

import {
  type PointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import type { NewMark, Pt } from '@/lib/quiz-tools/figure-marks'
import { appendPenPoint, finishMark, type NormRect, toNormalised } from '@/lib/quiz-tools/mark-path'
import type { InkState } from '@/lib/quiz-tools/tools-state'
import { isToolTarget } from '../quiz-key-actions'

/** Paints the stroke in progress without React state. */
export type DraftApi = { setDraft: (mark: NewMark | null) => void }

type Options = {
  surfaceRef: RefObject<HTMLElement | null>
  draft: RefObject<DraftApi | null>
  ink: InkState
  onCommit: (mark: NewMark) => void
}

type Stroke = { id: number; mark: NewMark; rect: NormRect; minStep: number }

/** Screen distance between two pen points, in CSS px. */
const PEN_STEP_PX = 2

function grow(mark: NewMark, p: Pt, minStep: number): NewMark {
  if (mark.kind === 'pen') return { ...mark, points: appendPenPoint(mark.points, p, minStep) }
  return { ...mark, b: p }
}

function pointsOf(e: PointerEvent<HTMLElement>): { clientX: number; clientY: number }[] {
  const co =
    typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : []
  return co.length > 0 ? co : [e]
}

function readRect(o: Options): NormRect | null {
  const r = o.surfaceRef.current?.getBoundingClientRect()
  return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
}

function inside(e: { clientX: number; clientY: number }, r: NormRect): boolean {
  return (
    e.clientX >= r.left &&
    e.clientX <= r.left + r.width &&
    e.clientY >= r.top &&
    e.clientY <= r.top + r.height
  )
}

function beginStroke(e: PointerEvent<HTMLElement>, o: Options): Stroke | null {
  const rect = readRect(o)
  if (!rect || !inside(e, rect)) return null
  const p = toNormalised({ x: e.clientX, y: e.clientY }, rect)
  if (!p) return null
  const { shape, colour } = o.ink
  const mark: NewMark =
    shape === 'pen' ? { kind: 'pen', colour, points: [p] } : { kind: shape, colour, a: p, b: p }
  return { id: e.pointerId, mark, rect, minStep: PEN_STEP_PX / Math.max(rect.width, rect.height) }
}

/** Re-reads the surface rect once per handler call; the figure may have zoomed since. */
function refreshRect(s: Stroke, o: Options): Stroke {
  const rect = readRect(o)
  if (!rect) return s
  return { ...s, rect, minStep: PEN_STEP_PX / Math.max(rect.width, rect.height) }
}

const norm = (e: { clientX: number; clientY: number }, s: Stroke): Pt | null =>
  toNormalised({ x: e.clientX, y: e.clientY }, s.rect)

function createDrawHandlers(o: { current: Options }) {
  let stroke: Stroke | null = null
  let frame = 0

  const paint = () => {
    frame = 0
    o.current.draft.current?.setDraft(stroke?.mark ?? null)
  }
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(paint)
  }
  const stop = () => {
    if (frame !== 0) cancelAnimationFrame(frame)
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
    stroke = refreshRect(stroke, o.current)
    for (const ev of pointsOf(e)) {
      const p = norm(ev, stroke)
      if (p) stroke = { ...stroke, mark: grow(stroke.mark, p, stroke.minStep) }
    }
    schedule()
  }
  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    if (!stroke || stroke.id !== e.pointerId) return
    const s = refreshRect(stroke, o.current)
    const p = norm(e, s)
    const done = finishMark(p ? grow(s.mark, p, s.minStep) : s.mark)
    stop()
    if (done) o.current.onCommit(done)
  }
  const onCancel = (e: PointerEvent<HTMLElement>) => {
    if (stroke && stroke.id === e.pointerId) stop()
  }

  return {
    cancel: stop,
    onAnyPointerDown,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onCancel,
      onLostPointerCapture: onCancel,
    },
  }
}

/**
 * Stage handlers that draw. The stroke lives in a closure and is painted through `draft`
 * (ref + rAF); React state changes once, at pointerup. Handlers are stable.
 */
export function useDrawPointer(options: Options & { drawing: boolean }) {
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })
  const api = useMemo(() => createDrawHandlers(latest), [])
  useEffect(() => {
    if (!options.drawing) api.cancel()
    return api.cancel
  }, [options.drawing, api])
  return { handlers: api.handlers, onAnyPointerDown: api.onAnyPointerDown }
}
