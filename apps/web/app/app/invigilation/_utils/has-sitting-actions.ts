import type { SittingStatus } from '@/lib/utils/sitting-status'

export function hasSittingActions(status: SittingStatus): boolean {
  return status === 'scheduled' || status === 'open'
}
