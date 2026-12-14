import type { PointerEvent } from 'react'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { isToolTarget } from '../quiz-key-actions'
import { beginErase, type EraseStroke, erasedIds, extendErase } from './erase-stroke'
import {
  type GestureHandlers,
  inside,
  type PointerOptions,
  pointsOf,
  readRect,
  toPt,
} from './stage-pointer'

type Erase = { s: EraseStroke; pending: Pt[] }

const queued = (e: Erase, pts: Pt[]): Erase => ({ ...e, pending: [...e.pending, ...pts] })

function begin(e: PointerEvent<HTMLElement>, cur: PointerOptions): Erase | null {
  const rect = readRect(cur)
  if (cur.ink.shape !== 'eraser' || !rect || !inside(e, rect)) return null
  const { marks, base } = cur
  return { s: beginErase({ id: e.pointerId, client: toPt(e), rect, marks, base }), pending: [] }
}

/** Applies the queued points; null when the marks changed since the gesture began (Undo). */
function advance(e: Erase, cur: PointerOptions): Erase | null {
  const rect = readRect(cur)
  if (!rect || e.s.marks !== cur.marks) return null
  let s = e.s
  for (const to of e.pending) s = extendErase({ s, to, rect, base: cur.base })
  return { s, pending: [] }
}

/**
 * Eraser gestures. Touched marks are hidden through `draft` on rAF; one `onErase` runs at
 * pointerup. Any change to the marks mid-gesture (Undo) abandons it.
 */
export function createEraseHandlers(o: { current: PointerOptions }): GestureHandlers {
  let erase: Erase | null = null
  let frame = 0
  let queuedFrame = false
  const cancel = () => {
    if (queuedFrame) cancelAnimationFrame(frame)
    queuedFrame = false
    erase = null
    o.current.draft.current?.restoreHidden()
  }
  /** Hit-tests the points gathered since the last frame and hides what they touch. */
  const flush = () => {
    queuedFrame = false
    if (!erase) return
    erase = advance(erase, o.current)
    if (!erase) return cancel()
    o.current.draft.current?.hide(erase.s.touched)
  }
  const schedule = () => {
    if (queuedFrame) return
    queuedFrame = true
    frame = requestAnimationFrame(flush)
  }
  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || erase || isToolTarget(e.target)) return
    const next = begin(e, o.current)
    if (!next) return
    e.currentTarget.setPointerCapture(e.pointerId)
    erase = next
  }
  const onAnyPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button === 0 && erase && erase.s.id !== e.pointerId) cancel()
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!erase || erase.s.id !== e.pointerId) return
    erase = queued(erase, pointsOf(e).map(toPt))
    schedule()
  }
  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    if (!erase || erase.s.id !== e.pointerId) return
    erase = queued(erase, [toPt(e)])
    flush()
    const ids = erase ? erasedIds(erase.s) : []
    cancel()
    if (ids.length > 0) o.current.onErase(ids)
  }
  const onAbort = (e: PointerEvent<HTMLElement>) => {
    if (erase && erase.s.id === e.pointerId) cancel()
  }
  return {
    cancel,
    onAnyPointerDown,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onAbort,
      onLostPointerCapture: onAbort,
    },
  }
}
