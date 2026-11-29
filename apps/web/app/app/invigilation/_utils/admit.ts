import { formatUtc } from '@/lib/utils/format-utc'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import type { RosterRow } from '../queries'

export function canAdmit(
  row: Pick<RosterRow, 'admittedAt' | 'sessionId'>,
  sittingStatus: SittingStatus,
): boolean {
  return sittingStatus === 'open' && row.admittedAt === null && row.sessionId === null
}

export function admitLabel(mode: SittingMode): string {
  return mode === 'remote' ? 'ID and room checked — admit' : 'ID checked — admit'
}

export function admittedText(row: Pick<RosterRow, 'admittedAt'>): string {
  if (!row.admittedAt) return '—'
  return formatUtc(
    row.admittedAt,
    { hour: '2-digit', minute: '2-digit', second: '2-digit' },
    { label: false },
  )
}
