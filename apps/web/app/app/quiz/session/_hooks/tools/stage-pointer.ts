import type { PointerEvent, RefObject } from 'react'
import type { Size } from '@/lib/quiz-tools/clamp'
import type { Mark, NewMark, Pt } from '@/lib/quiz-tools/figure-marks'
import type { NormRect } from '@/lib/quiz-tools/mark-path'
import type { InkState } from '@/lib/quiz-tools/tools-state'

/** Paints the stroke in progress and hides marks while erasing, without React state. */
export type DraftApi = {
  setDraft: (mark: NewMark | null) => void
  /** Hides the marks with these ids (display only; React state is untouched). */
  hide: (ids: readonly number[]) => void
  restoreHidden: () => void
}

export type PointerOptions = {
  surfaceRef: RefObject<HTMLElement | null>
  draft: RefObject<DraftApi | null>
  ink: InkState
  marks: readonly Mark[]
  base: Size
  onCommit: (mark: NewMark) => void
  onErase: (ids: number[]) => void
}

export type ClientPt = { clientX: number; clientY: number }

export const toPt = (e: ClientPt): Pt => ({ x: e.clientX, y: e.clientY })

export function pointsOf(e: PointerEvent<HTMLElement>): ClientPt[] {
  const co =
    typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : []
  return co.length > 0 ? co : [e]
}

export function readRect(o: PointerOptions): NormRect | null {
  const r = o.surfaceRef.current?.getBoundingClientRect()
  return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
}

export function inside(e: ClientPt, r: NormRect): boolean {
  return (
    e.clientX >= r.left &&
    e.clientX <= r.left + r.width &&
    e.clientY >= r.top &&
    e.clientY <= r.top + r.height
  )
}

/** The handlers one gesture kind adds to the stage. */
export type GestureHandlers = {
  cancel: () => void
  onAnyPointerDown: (e: PointerEvent<HTMLElement>) => void
  handlers: {
    onPointerDown: (e: PointerEvent<HTMLElement>) => void
    onPointerMove: (e: PointerEvent<HTMLElement>) => void
    onPointerUp: (e: PointerEvent<HTMLElement>) => void
    onPointerCancel: (e: PointerEvent<HTMLElement>) => void
    onLostPointerCapture: (e: PointerEvent<HTMLElement>) => void
  }
}
