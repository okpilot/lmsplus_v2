import type { PointerEvent, RefObject } from 'react'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import { FC_PAD, faceRange, maxFaceSize } from '@/lib/quiz-tools/flight-computer/fc-view'
import { type Box, boundsOf, chromeOf, FC_MARGIN as MARGIN } from './fc-bounds'

export type ResizeOptions = {
  rootRef: RefObject<HTMLElement | null>
  /** Rendered face size, px: the committed size cut to the viewport. */
  size: number
  /** Committed window position. */
  pos: Pt | undefined
  onCommit: (size: number, pos: Pt) => void
}

type Live = { size: number; pos: Pt }
type Drag = { id: number; x: number; y: number; size: number; chrome: number; at: Pt; live: Live }

function liveOf(d: Drag, e: { clientX: number; clientY: number }, box: Box): Live {
  const max = maxFaceSize({ w: box.w, h: box.h }, d.chrome, MARGIN)
  const mean = (e.clientX - d.x + (e.clientY - d.y)) / 2
  const range = faceRange(max)
  const size = Math.round(Math.min(range.max, Math.max(range.min, d.size + mean)))
  const [w, h] = [size + FC_PAD, d.chrome + size]
  return {
    size,
    pos: {
      x: Math.max(box.l + MARGIN, Math.min(d.at.x, box.l + box.w - w - MARGIN)),
      y: Math.max(box.t, Math.min(d.at.y, box.t + box.h - h - MARGIN)),
    },
  }
}

function write(root: HTMLElement | null, live: Live | { size: number; pos: Pt | undefined }) {
  if (!root) return
  root.style.setProperty('--fc-size', `${live.size}px`)
  if (!live.pos) return
  root.style.left = `${live.pos.x}px`
  root.style.top = `${live.pos.y}px`
}

/**
 * Corner grip. The live size and position go to `--fc-size`, `left` and `top` (ref + rAF);
 * `onCommit` runs once on pointerup. Cancel puts the committed values back.
 */
export function createResizeGesture(o: { current: ResizeOptions }) {
  let drag: Drag | null = null
  let frame = 0

  const stop = (restore: boolean) => {
    cancelAnimationFrame(frame)
    frame = 0
    drag = null
    if (restore) write(o.current.rootRef.current, o.current)
  }

  const onDown = (e: PointerEvent<HTMLElement>) => {
    const root = o.current.rootRef.current
    if (e.button !== 0 || !root) return
    e.stopPropagation()
    const r = root.getBoundingClientRect()
    const at = { x: r.left, y: r.top }
    const { size } = o.current
    const live = { size, pos: at }
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      size,
      chrome: chromeOf(root, size),
      at,
      live,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const root = o.current.rootRef.current
    if (!drag || drag.id !== e.pointerId || !root) return
    drag.live = liveOf(drag, e, boundsOf(root))
    if (frame === 0)
      frame = requestAnimationFrame(() => {
        frame = 0
        if (drag) write(o.current.rootRef.current, drag.live)
      })
  }
  const onUp = (e: PointerEvent<HTMLElement>) => {
    const d = drag
    if (!d || d.id !== e.pointerId) return
    stop(false)
    if (d.live.size !== d.size) o.current.onCommit(d.live.size, d.live.pos)
    else write(o.current.rootRef.current, o.current)
  }
  const onCancel = (e: PointerEvent<HTMLElement>) => {
    if (drag && drag.id === e.pointerId) stop(true)
  }
  return { cancel: () => stop(true), onDown, onMove, onUp, onCancel }
}
