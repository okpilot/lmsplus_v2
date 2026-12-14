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
  const minTop =
    document.querySelector('[data-session-header]')?.getBoundingClientRect().bottom ?? 0
  const r = root.getBoundingClientRect()
  return defaultWindowPos({
    column,
    rail,
    viewport: { w, h },
    size: { w: r.width, h: r.height },
    minTop,
  })
}

/**
 * Desktop only. Places an unplaced window left of the question column or in the
 * bottom-right corner. Clamps a stored position into view on mount, when
 * desktop turns true, and when the viewport shrinks.
 */
export function useToolWindowPos(a: {
  root: RefObject<HTMLElement | null>
  pos: Pt | undefined
  desktop: boolean
  onMove: (pos: Pt) => void
}) {
  const { root, pos, desktop, onMove } = a

  useLayoutEffect(() => {
    if (!desktop || !root.current) return
    if (!pos) {
      onMove(place(root.current))
      return
    }
    const r = root.current.getBoundingClientRect()
    const next = clampWindowPos({ pos, size: { w: r.width, h: r.height }, viewport: viewport() })
    if (next.x !== pos.x || next.y !== pos.y) onMove(next)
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
