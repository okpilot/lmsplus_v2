import type { SittingStatus } from '@/lib/utils/sitting-status'

const DAY_MS = 86_400_000

const utcDay = (ms: number) => Math.floor(ms / DAY_MS)

/** Whether the sitting page should auto-refresh: live sittings only. */
export function shouldPoll(
  s: { status: SittingStatus; running: number; scheduledAt: string },
  nowMs: number,
): boolean {
  switch (s.status) {
    case 'open':
      return true
    case 'closed':
      return s.running > 0
    case 'scheduled': {
      const at = Date.parse(s.scheduledAt)
      return !Number.isNaN(at) && utcDay(at) === utcDay(nowMs)
    }
    default:
      return false
  }
}
