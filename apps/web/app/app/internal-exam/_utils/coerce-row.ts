import { isSittingStatus, type SittingStatus } from '@/lib/utils/sitting-status'

// Generated RETURNS TABLE types mark every column non-null; NULL still arrives at runtime.
export function asString(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

export function asNullableString(v: unknown): string | null {
  return typeof v === 'string' ? v : null
}

/** Null, not a guess: `cancelled` would tell the student a live sitting had been called off. */
export function asSittingStatus(v: unknown): SittingStatus | null {
  if (isSittingStatus(v)) return v
  console.error('[internal-exam] unknown sitting status:', v)
  return null
}
