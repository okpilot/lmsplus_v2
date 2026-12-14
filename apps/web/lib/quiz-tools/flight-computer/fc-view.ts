export const FC_ZOOM_MIN = 1
export const FC_ZOOM_MAX = 4
export const FC_SIZE_DEFAULT = 320
export const FC_SIZE_MIN = 260
export const FC_SIZE_MAX = 4000
/** Window width minus face: 2 x 8 px padding. */
export const FC_PAD = 16

/** Zoom and pan of the face. Pan is a fraction of the face size, so it survives a resize. */
export type FcView = { z: number; fx: number; fy: number }
export const FC_FIT: FcView = { z: 1, fx: 0, fy: 0 }

const within = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

export function clampView(v: FcView): FcView {
  const z = within(v.z, FC_ZOOM_MIN, FC_ZOOM_MAX)
  return { z, fx: within(v.fx, 1 - z, 0), fy: within(v.fy, 1 - z, 0) }
}

/** Zoom to `z`, keeping the face point under `at` (px from the clip's top-left) fixed. */
// biome-ignore lint/complexity/useMaxParams: positional API fixed by fc-view.test.ts
export function zoomView(v: FcView, z: number, at: { x: number; y: number }, size: number): FcView {
  const next = within(z, FC_ZOOM_MIN, FC_ZOOM_MAX)
  const k = next / v.z
  return clampView({
    z: next,
    fx: (at.x - (at.x - v.fx * size) * k) / size,
    fy: (at.y - (at.y - v.fy * size) * k) / size,
  })
}

/** Smallest face a short viewport may force. */
export const FC_FACE_FLOOR = 160
/** Window height minus face when the window has no layout box (jsdom, not laid out). */
export const FC_CHROME_FALLBACK = 120

/** Largest face that fits the viewport minus `margin`, never below FC_FACE_FLOOR. */
export function maxFaceSize(vp: { w: number; h: number }, chromeH: number, margin: number): number {
  return Math.max(FC_FACE_FLOOR, Math.min(vp.w - FC_PAD - 2 * margin, vp.h - chromeH - 2 * margin))
}

/** Drag range of the face size: FC_SIZE_MIN unless `max` is smaller. */
export const faceRange = (max: number): { min: number; max: number } => ({
  min: Math.min(FC_SIZE_MIN, max),
  max,
})

const WHEEL_RATE = 0.0015
const WHEEL_UNIT: Record<number, number> = { 0: 1, 1: 16, 2: 400 }

/** Zoom after a wheel tick; `mode` is `WheelEvent.deltaMode`. */
export function wheelZoom(z: number, deltaY: number, mode = 0): number {
  return within(
    z * Math.exp(-deltaY * (WHEEL_UNIT[mode] ?? 1) * WHEEL_RATE),
    FC_ZOOM_MIN,
    FC_ZOOM_MAX,
  )
}

/** Zoom factor of the + and - buttons. */
export const FC_ZOOM_STEP = 1.25

/** CSS `transform` of the zoom box. Pan is a fraction of the face, so it follows `--fc-size`. */
export const viewTransform = (v: FcView): string =>
  `translate(calc(var(--fc-size) * ${v.fx}), calc(var(--fc-size) * ${v.fy})) scale(${v.z})`
