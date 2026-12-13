'use client'

import { type PointerEvent, type RefObject, useRef } from 'react'
import { clampWindowPos } from '@/lib/quiz-tools/clamp'
import type { Pt } from '@/lib/quiz-tools/figure-marks'

type DragStart = { pointerId: number; dx: number; dy: number }

/** Pointer-capture drag from the title bar; every move is clamped so the bar stays in view. */
export function useTitleBarDrag(a: {
  root: RefObject<HTMLElement | null>
  pos: Pt | undefined
  desktop: boolean
  onMove: (pos: Pt) => void
}) {
  const { root, pos, desktop, onMove } = a
  const drag = useRef<DragStart | null>(null)

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (!desktop || e.button !== 0 || !root.current) return
    if (e.target instanceof Element && e.target.closest('button')) return
    const r = root.current.getBoundingClientRect()
    const origin = pos ?? { x: r.left, y: r.top }
    drag.current = { pointerId: e.pointerId, dx: e.clientX - origin.x, dy: e.clientY - origin.y }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    const r = root.current?.getBoundingClientRect()
    if (!d || !r || d.pointerId !== e.pointerId) return
    onMove(
      clampWindowPos({
        pos: { x: e.clientX - d.dx, y: e.clientY - d.dy },
        size: { w: r.width, h: r.height },
        viewport: { w: window.innerWidth, h: window.innerHeight },
      }),
    )
  }
  const onPointerUp = () => {
    drag.current = null
  }

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp }
}
