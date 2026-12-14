import type { Size } from './clamp'
import type { Pt } from './figure-marks'

/** Zoom `z`; `tx`/`ty` are the pan offset in px from the centred position. */
export interface View {
  z: number
  tx: number
  ty: number
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 8
export const ZOOM_STEP = 1.25
export const INITIAL_VIEW: View = { z: 1, tx: 0, ty: 0 }

const within = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** An image with no intrinsic size renders at 300x150 (HTML default object size). */
export const DEFAULT_IMAGE_SIZE: Size = { w: 300, h: 150 }

/** The image at zoom 1: contained in the stage. */
export function fitSize(a: { natural: Size; stage: Size }): Size {
  const { natural, stage } = a
  if (natural.w <= 0 || natural.h <= 0 || stage.w <= 0 || stage.h <= 0) return { w: 0, h: 0 }
  const k = Math.min(stage.w / natural.w, stage.h / natural.h)
  return { w: natural.w * k, h: natural.h * k }
}

function clampAxis(t: number, shown: number, stage: number): number {
  if (shown <= stage) return 0
  const max = (shown - stage) / 2
  return within(t, -max, max)
}

/** Keeps the image inside the stage: centred when smaller, edge-bound when larger. */
export function clampView(a: { view: View; stage: Size; base: Size }): View {
  const { view, stage, base } = a
  const z = within(view.z, MIN_ZOOM, MAX_ZOOM)
  return {
    z,
    tx: clampAxis(view.tx, base.w * z, stage.w),
    ty: clampAxis(view.ty, base.h * z, stage.h),
  }
}

/** Multiply the zoom by `factor`, keeping the stage point `at` fixed. */
export function zoomAt(a: { view: View; factor: number; at: Pt; stage: Size; base: Size }): View {
  const { view, factor, at, stage, base } = a
  const z = within(view.z * factor, MIN_ZOOM, MAX_ZOOM)
  const k = z / view.z
  const left = (stage.w - base.w * view.z) / 2 + view.tx
  const top = (stage.h - base.h * view.z) / 2 + view.ty
  const nextLeft = at.x - (at.x - left) * k
  const nextTop = at.y - (at.y - top) * k
  return clampView({
    view: {
      z,
      tx: nextLeft - (stage.w - base.w * z) / 2,
      ty: nextTop - (stage.h - base.h * z) / 2,
    },
    stage,
    base,
  })
}

/** CSS transform for the figure surface, which is centred in the stage by `top-1/2 left-1/2`. */
export function surfaceTransform(v: View): string {
  return `translate(calc(-50% + ${v.tx}px), calc(-50% + ${v.ty}px))`
}
