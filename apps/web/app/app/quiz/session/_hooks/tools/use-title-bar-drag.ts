'use client'

import { type PointerEvent, type RefObject, useEffect, useRef } from 'react'
import { clampPoint, clampWindowPos } from '@/lib/quiz-tools/clamp'
import type { Pt } from '@/lib/quiz-tools/figure-marks'

type Drag = {
  pointerId: number
  dx: number
  dy: number
  origin: Pt
  current: Pt
  raf: number | null
}

/** Pointer-to-origin offset; container mode measures from the container's top-left. */
function frameOrigin(container: HTMLElement | null | undefined): Pt {
  const r = container?.getBoundingClientRect()
  return r ? { x: r.left, y: r.top } : { x: 0, y: 0 }
}

function clampedPos(a: {
  d: Drag
  e: { clientX: number; clientY: number }
  el: HTMLElement
  container: HTMLElement | null | undefined
}): Pt {
  const { d, e, el, container } = a
  const r = el.getBoundingClientRect()
  const o = frameOrigin(container)
  const pos = { x: e.clientX - o.x - d.dx, y: e.clientY - o.y - d.dy }
  const cr = container?.getBoundingClientRect()
  if (cr) {
    return clampPoint({
      pos,
      viewport: { w: Math.max(0, cr.width - r.width), h: Math.max(0, cr.height - r.height) },
    })
  }
  return clampWindowPos({
    pos,
    size: { w: r.width, h: r.height },
    viewport: { w: window.innerWidth, h: window.innerHeight },
  })
}

/**
 * Pointer-capture drag from the title bar. During the drag the window moves by a
 * transform written straight to the element (no React state, no dispatch); the final
 * clamped position commits once on pointer up. Every move is clamped so the bar stays in view.
 * With `container` the position is relative to it and the whole card stays inside it.
 */
export function useTitleBarDrag(a: {
  root: RefObject<HTMLElement | null>
  container?: RefObject<HTMLElement | null>
  pos: Pt | undefined
  desktop: boolean
  onMove: (pos: Pt) => void
}) {
  const { root, container, pos, desktop, onMove } = a
  const drag = useRef<Drag | null>(null)

  const stop = (clear: boolean) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    if (d.raf !== null) cancelAnimationFrame(d.raf)
    if (clear && root.current) root.current.style.transform = ''
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: stop only reads refs; cleanup must run on unmount only
  useEffect(() => () => stop(true), [])

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (!desktop || e.button !== 0 || !root.current) return
    if (e.target instanceof Element && e.target.closest('button')) return
    const r = root.current.getBoundingClientRect()
    const o = frameOrigin(container?.current)
    const origin = pos ?? { x: r.left - o.x, y: r.top - o.y }
    drag.current = {
      pointerId: e.pointerId,
      dx: e.clientX - o.x - origin.x,
      dy: e.clientY - o.y - origin.y,
      origin,
      current: origin,
      raf: null,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    const el = root.current
    if (!d || !el || d.pointerId !== e.pointerId) return
    d.current = clampedPos({ d, e, el, container: container?.current })
    if (d.raf !== null) return
    d.raf = requestAnimationFrame(() => {
      d.raf = null
      el.style.transform = `translate3d(${d.current.x - d.origin.x}px, ${d.current.y - d.origin.y}px, 0)`
    })
  }
  const onPointerUp = () => {
    const d = drag.current
    if (!d) return
    stop(false)
    const moved = d.current.x !== d.origin.x || d.current.y !== d.origin.y
    if (moved) onMove(d.current)
    else if (root.current) root.current.style.transform = ''
  }
  const onPointerCancel = () => stop(true)

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture: onPointerCancel,
  }
}
