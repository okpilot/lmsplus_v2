import type { Pt } from './figure-marks'

export interface Fold {
  anchor: 'top' | 'bottom'
  edge: number
}

const within = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** The card edge that stays fixed when the card folds or restores: top edge when the card's centre is above the container midline, else bottom edge. */
export function foldAnchor(a: { top: number; height: number; containerH: number }): Fold {
  return a.top + a.height / 2 < a.containerH / 2
    ? { anchor: 'top', edge: a.top }
    : { anchor: 'bottom', edge: a.top + a.height }
}

export function foldedTop(a: { fold: Fold; height: number; containerH: number }): number {
  const raw = a.fold.anchor === 'top' ? a.fold.edge : a.fold.edge - a.height
  return within(raw, 0, Math.max(0, a.containerH - a.height))
}

export function defaultCardPos(a: {
  container: { w: number; h: number }
  size: { w: number; h: number }
  margin: number
}): Pt {
  return {
    x: within(a.container.w - a.size.w - a.margin, 0, Math.max(0, a.container.w - a.size.w)),
    y: within(a.container.h - a.size.h - a.margin, 0, Math.max(0, a.container.h - a.size.h)),
  }
}
