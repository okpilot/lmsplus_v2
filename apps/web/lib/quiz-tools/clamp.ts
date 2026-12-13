import type { Pt } from './figure-marks'

export interface Size {
  w: number
  h: number
}

export const TITLE_BAR_H = 40
export const MIN_GRAB_W = 64

const finiteOr0 = (n: number): number => (Number.isFinite(n) ? n : 0)
const within = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

export function clampWindowPos(a: { pos: Pt; size: Size; viewport: Size }): Pt {
  const { size, viewport } = a
  const grab = Math.min(MIN_GRAB_W, size.w, viewport.w)
  return {
    x: within(finiteOr0(a.pos.x), grab - size.w, viewport.w - grab),
    y: within(
      finiteOr0(a.pos.y),
      0,
      Math.max(0, Math.min(viewport.h - TITLE_BAR_H, viewport.h - size.h)),
    ),
  }
}

export function clampPoint(a: { pos: Pt; viewport: Size }): Pt {
  return {
    x: within(finiteOr0(a.pos.x), 0, a.viewport.w),
    y: within(finiteOr0(a.pos.y), 0, a.viewport.h),
  }
}
