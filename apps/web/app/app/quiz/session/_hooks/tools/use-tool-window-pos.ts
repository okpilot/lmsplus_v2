'use client'

import { type RefObject, useEffect, useLayoutEffect } from 'react'
import { clampWindowPos } from '@/lib/quiz-tools/clamp'
import { defaultWindowPos } from '@/lib/quiz-tools/default-window-pos'
import type { Pt } from '@/lib/quiz-tools/figure-marks'

function viewport() {
  return { w: window.innerWidth, h: window.innerHeight }
}

function place(root: HTMLElement): Pt {
  const { w, h } = viewport()
  // No layout markers: a zero-width strip at the right edge, which selects the corner.
  const edge = { left: w, right: w, top: 0, bottom: h }
  const column = document.querySelector('[data-quiz-column]')?.getBoundingClientRect() ?? edge
  const rail = document.querySelector('[data-quiz-rail]')?.getBoundingClientRect() ?? edge
  const r = root.getBoundingClientRect()
  return defaultWindowPos({ column, rail, viewport: { w, h }, size: { w: r.width, h: r.height } })
}

/**
 * Desktop only. Places the window once, left of the question column or in the
 * bottom-right corner, and pulls it back into view when the viewport shrinks.
 */
export function useToolWindowPos(a: {
  root: RefObject<HTMLElement | null>
  pos: Pt | undefined
  desktop: boolean
  onMove: (pos: Pt) => void
}) {
  const { root, pos, desktop, onMove } = a

  useLayoutEffect(() => {
    if (pos || !desktop || !root.current) return
    onMove(place(root.current))
  }, [root, pos, desktop, onMove])

  useEffect(() => {
    if (!pos || !desktop) return
    const reclamp = () => {
      const r = root.current?.getBoundingClientRect()
      if (!r) return
      const next = clampWindowPos({ pos, size: { w: r.width, h: r.height }, viewport: viewport() })
      if (next.x !== pos.x || next.y !== pos.y) onMove(next)
    }
    window.addEventListener('resize', reclamp)
    return () => window.removeEventListener('resize', reclamp)
  }, [root, pos, desktop, onMove])
}
