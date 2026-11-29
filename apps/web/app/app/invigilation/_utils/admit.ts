import type { EntryStatus } from '@/app/app/admin/internal-exams/sittings/types'
import { formatUtc } from '@/lib/utils/format-utc'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import type { SittingView } from '../[sittingId]/load-sitting-view'
import type { RosterRow } from '../queries'

export type AdmitContext = { sittingId: string; status: SittingStatus; mode: SittingMode }

const ADMITTABLE_STATUSES: ReadonlySet<EntryStatus> = new Set([
  'no_code',
  'ready',
  'expired',
  'voided',
  'voided_attempt',
  'discarded',
])

export function canAdmit(
  row: Pick<RosterRow, 'admittedAt' | 'status'>,
  sittingStatus: SittingStatus,
): boolean {
  return sittingStatus === 'open' && row.admittedAt === null && ADMITTABLE_STATUSES.has(row.status)
}

export function admitColumn(admit: AdmitContext | null): boolean {
  return admit !== null && admit.status === 'open'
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

export function admitSubject(name: string, subjectShort: string): string {
  return `${name} (${subjectShort})`
}

export function admitContext(view: SittingView): AdmitContext | null {
  if (view.degraded || !view.sitting) return null
  return { sittingId: view.sitting.id, status: view.sitting.status, mode: view.sitting.mode }
}
