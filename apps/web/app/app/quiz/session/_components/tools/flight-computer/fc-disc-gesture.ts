import type { PointerEvent } from 'react'
import {
  angleAbout,
  rotateStyle,
  toFraction,
  turnBetween,
} from '@/lib/quiz-tools/flight-computer/fc-gesture'
import { discAt, isDraggable } from '@/lib/quiz-tools/flight-computer/hit-test'
import type { FcDisc } from '@/lib/quiz-tools/tools-state'
import { coalesced, type FacePointerOptions, type Gesture } from './fc-pointer-types'

type Box = { left: number; top: number; width: number; height: number }
type Grab = {
  id: number
  disc: FcDisc
  start: number
  angle: number
  prev: number
  /** The face rect `prev` was measured against. */
  box: Box
}

const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height })
const sameBox = (a: Box, b: Box) =>
  a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height

const grabOf = (
  e: PointerEvent<HTMLElement>,
  rect: DOMRect,
  held: Pick<Grab, 'disc' | 'start'>,
): Grab => ({
  id: e.pointerId,
  ...held,
  angle: held.start,
  prev: angleAbout(e, rect),
  box: boxOf(rect),
})

/** The face moved or resized (wheel zoom, resize, window move): measure afresh, no turn. */
function rebase(g: Grab, e: PointerEvent<HTMLElement>, rect: DOMRect) {
  const box = boxOf(rect)
  if (sameBox(g.box, box)) return
  g.prev = angleAbout(e, rect)
  g.box = box
}

/** The disc image and its marks SVG turn together. */
const layersOf = (face: HTMLElement | null, disc: FcDisc): HTMLElement[] =>
  Array.from(
    face?.querySelectorAll<HTMLElement>(`[data-fc-layer="${disc}"], [data-fc-marks="${disc}"]`) ??
      [],
  )

/**
 * Turn a disc by dragging it. The live angle goes straight to the disc's style (ref + rAF);
 * the reducer gets one `onRotate` on pointerup. Cancel puts the committed angle back.
 */
export function createDiscGesture(o: { current: FacePointerOptions }): Gesture {
  let grab: Grab | null = null
  let frame = 0

  const paint = (disc: FcDisc, deg: number) => {
    for (const el of layersOf(o.current.faceRef.current, disc))
      el.style.transform = rotateStyle(deg) ?? ''
  }
  const stop = (restore: boolean) => {
    cancelAnimationFrame(frame)
    frame = 0
    const g = grab
    grab = null
    if (g && restore) paint(g.disc, g.start)
  }
  const schedule = () => {
    if (frame === 0)
      frame = requestAnimationFrame(() => {
        frame = 0
        if (grab) paint(grab.disc, grab.angle)
      })
  }

  const onDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || o.current.mode !== 'off') return
    if (grab) return stop(true)
    const face = o.current.faceRef.current
    const rect = face?.getBoundingClientRect()
    const at = rect && toFraction(e, rect)
    const hit = at && discAt(o.current.side, at, o.current.rotations)
    if (!rect || !hit || !isDraggable(hit)) return
    const disc = hit as FcDisc
    grab = grabOf(e, rect, { disc, start: o.current.rotations[disc] ?? 0 })
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const rect = o.current.faceRef.current?.getBoundingClientRect()
    if (!grab || grab.id !== e.pointerId || !rect) return
    rebase(grab, e, rect)
    for (const p of coalesced(e)) {
      const now = angleAbout(p, rect)
      grab.angle += turnBetween(grab.prev, now)
      grab.prev = now
    }
    schedule()
  }
  const onUp = (e: PointerEvent<HTMLElement>) => {
    const g = grab
    if (!g || g.id !== e.pointerId) return
    stop(false)
    if (g.angle !== g.start) o.current.onRotate(g.disc, g.angle)
    else paint(g.disc, g.start)
  }
  const onCancel = (e: PointerEvent<HTMLElement>) => {
    if (grab && grab.id === e.pointerId) stop(true)
  }
  return { cancel: () => stop(true), onDown, onMove, onUp, onCancel }
}
