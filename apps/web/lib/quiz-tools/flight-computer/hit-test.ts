import type { Pt } from '../figure-marks'
import type { FcDisc, FcSide } from '../tools-state'
import masksJson from './data/masks.json'

export type MaskKey = FcDisc | 'calc-center' | 'wind-center'

export const SIDE_DISCS: Record<FcSide, readonly MaskKey[]> = {
  calculator: ['calc-rear', 'calc-inner', 'calc-cursor', 'calc-center'],
  wind: ['wind-rear', 'wind-inner', 'wind-overlay', 'wind-center'],
}

export function isDraggable(k: MaskKey): boolean {
  return !k.endsWith('-center')
}

export function toDiscFrame(fx: number, fy: number, rotationDeg: number): Pt {
  const dx = fx - 0.5
  const dy = fy - 0.5
  const rad = (-rotationDeg * Math.PI) / 180
  return { x: dx * Math.cos(rad) - dy * Math.sin(rad), y: dx * Math.sin(rad) + dy * Math.cos(rad) }
}

const masks: Record<string, { n: number; bits: string } | undefined> = masksJson

export function hitTest(k: MaskKey, p: Pt, rotationDeg: number): boolean {
  const m = masks[k]
  if (!m) return false
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(rotationDeg)) return false
  const d = toDiscFrame(p.x, p.y, rotationDeg)
  const px = Math.floor((d.x + 0.5) * m.n)
  const py = Math.floor((d.y + 0.5) * m.n)
  if (px < 0 || px >= m.n || py < 0 || py >= m.n) return false
  const bits = Uint8Array.from(atob(m.bits), (c) => c.charCodeAt(0))
  const i = py * m.n + px
  return (((bits[i >> 3] ?? 0) >> (i & 7)) & 1) === 1
}

export function discAt(
  side: FcSide,
  p: Pt,
  rotations: Partial<Record<MaskKey, number>>,
): MaskKey | null {
  for (const k of [...SIDE_DISCS[side]].reverse()) {
    if (hitTest(k, p, rotations[k] ?? 0)) return k
  }
  return null
}
