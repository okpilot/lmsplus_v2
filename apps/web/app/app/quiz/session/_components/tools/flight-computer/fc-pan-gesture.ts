import type { PointerEvent, RefObject } from 'react'
import { clampView, type FcView, viewTransform } from '@/lib/quiz-tools/flight-computer/fc-view'
import type { Gesture } from './fc-pointer-types'

export type PanOptions = {
  clipRef: RefObject<HTMLElement | null>
  /** The element the zoom and pan transform is written to. */
  boxRef: RefObject<HTMLElement | null>
  view: FcView
  /** Pan is on and the face is zoomed in. */
  enabled: boolean
  onView: (view: FcView) => void
}

type Drag = { id: number; x: number; y: number; from: FcView; live: FcView; size: number }

/** A wheel zoom during the drag changed the view: restart the drag from it at the pointer. */
function rebase(d: Drag, e: PointerEvent<HTMLElement>, v: FcView) {
  if (v.z === d.from.z && v.fx === d.from.fx && v.fy === d.from.fy) return
  d.from = v
  d.live = v
  d.x = e.clientX
  d.y = e.clientY
}

/**
 * Drag the zoomed face. The live view goes to the zoom box's transform (ref + rAF);
 * the reducer gets one `onView` on pointerup. Cancel puts the committed view back.
 */
export function createPanGesture(o: { current: PanOptions }): Gesture {
  let drag: Drag | null = null
  let frame = 0

  const paint = (v: FcView) => {
    const box = o.current.boxRef.current
    if (box) box.style.transform = viewTransform(v)
  }
  const stop = (restore: boolean) => {
    cancelAnimationFrame(frame)
    frame = 0
    const d = drag
    drag = null
    if (d && restore) paint(o.current.view)
  }

  const onDown = (e: PointerEvent<HTMLElement>) => {
    const rect = o.current.clipRef.current?.getBoundingClientRect()
    if (e.button !== 0 || !o.current.enabled || !rect) return
    if (drag) return stop(true)
    const { view: from } = o.current
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from, live: from, size: rect.width }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag
    if (!d || d.id !== e.pointerId) return
    rebase(d, e, o.current.view)
    d.live = clampView({
      z: d.from.z,
      fx: d.from.fx + (e.clientX - d.x) / d.size,
      fy: d.from.fy + (e.clientY - d.y) / d.size,
    })
    if (frame === 0)
      frame = requestAnimationFrame(() => {
        frame = 0
        if (drag) paint(drag.live)
      })
  }
  const onUp = (e: PointerEvent<HTMLElement>) => {
    const d = drag
    if (!d || d.id !== e.pointerId) return
    rebase(d, e, o.current.view)
    const moved = d.live.fx !== d.from.fx || d.live.fy !== d.from.fy
    stop(!moved)
    if (moved) o.current.onView(d.live)
  }
  const onCancel = (e: PointerEvent<HTMLElement>) => {
    if (drag && drag.id === e.pointerId) stop(true)
  }
  return { cancel: () => stop(true), onDown, onMove, onUp, onCancel }
}
