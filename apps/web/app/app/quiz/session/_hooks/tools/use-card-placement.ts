'use client'

import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { defaultCardPos, type Fold, foldAnchor, foldedTop } from '@/lib/quiz-tools/card-fold'
import { clampPoint } from '@/lib/quiz-tools/clamp'
import type { Pt } from '@/lib/quiz-tools/figure-marks'

export const CARD_MARGIN = 16

type Box = { w: number; h: number }

function targetPos(a: { pos: Pt | undefined; size: Box; box: Box; fold: Fold | null }): Pt {
  const { pos, size, box, fold } = a
  if (!pos) return defaultCardPos({ container: box, size, margin: CARD_MARGIN })
  const y = fold ? foldedTop({ fold, height: size.h, containerH: box.h }) : pos.y
  return clampPoint({
    pos: { x: pos.x, y },
    viewport: { w: Math.max(0, box.w - size.w), h: Math.max(0, box.h - size.h) },
  })
}

const isAt = (a: Pt | undefined, b: Pt | null): boolean => !!a && !!b && a.x === b.x && a.y === b.y

/**
 * Desktop only. Places an unplaced card at the bottom-right of its container, keeps a stored
 * position inside it (mount, container or card resize) and holds the anchored edge fixed
 * while the card folds. Commits only when the position changes. A card still at its default
 * placement follows the corner on resize, fold and restore.
 */
export function useCardPlacement(a: {
  root: RefObject<HTMLElement | null>
  pos: Pt | undefined
  minimised: boolean
  desktop: boolean
  onMove: (pos: Pt) => void
}) {
  const { root, pos, minimised, desktop, onMove } = a
  const container = useRef<HTMLElement | null>(null)
  const fold = useRef<Fold | null>(null)
  const prevMinimised = useRef(minimised)
  const latest = useRef({ pos, onMove })
  const auto = useRef<Pt | null>(null)

  const place = useCallback(
    (withFold: boolean) => {
      const el = root.current
      const host = container.current
      if (!el || !host || host.clientWidth === 0 || host.clientHeight === 0) return
      const { pos: current, onMove: commit } = latest.current
      const atDefault = isAt(current, auto.current)
      const next = targetPos({
        pos: atDefault ? undefined : current,
        size: { w: el.offsetWidth, h: el.offsetHeight },
        box: { w: host.clientWidth, h: host.clientHeight },
        fold: withFold ? fold.current : null,
      })
      if (!current || atDefault) auto.current = next
      if (!current || next.x !== current.x || next.y !== current.y) commit(next)
    },
    [root],
  )

  useLayoutEffect(() => {
    container.current = root.current?.parentElement ?? null
    latest.current = { pos, onMove }
    const folding = prevMinimised.current !== minimised
    prevMinimised.current = minimised
    if (desktop) place(folding)
    fold.current = null
  }, [root, pos, onMove, minimised, desktop, place])

  useEffect(() => {
    const host = container.current
    const el = root.current
    if (!desktop || !host || !el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => place(false))
    ro.observe(host)
    ro.observe(el)
    return () => ro.disconnect()
  }, [root, desktop, place])

  /** Call before toggling `minimised`: remembers which edge stays fixed. */
  const markFold = () => {
    if (!root.current || !container.current || !pos) return
    fold.current = foldAnchor({
      top: pos.y,
      height: root.current.offsetHeight,
      containerH: container.current.clientHeight,
    })
  }

  return { container, markFold }
}
