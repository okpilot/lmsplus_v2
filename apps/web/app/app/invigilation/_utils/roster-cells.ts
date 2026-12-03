import { END_REASON_KIND_LABEL } from '@/lib/utils/ended-label'
import { formatUtc } from '@/lib/utils/format-utc'
import {
  codeValidityText,
  entryStatusText,
  showsCode,
} from '../../admin/internal-exams/sittings/_utils/entry-text'
import { LIVE_ENTRY_STATUSES } from '../../admin/internal-exams/sittings/types'
import type { RosterRow } from '../queries'

export function answeredText(r: Pick<RosterRow, 'answeredCount' | 'totalQuestions'>): string {
  if (r.totalQuestions === null) return '—'
  return `${r.answeredCount ?? 0} / ${r.totalQuestions}`
}

/** Passed / Failed with the rounded score; null while there is no graded outcome. */
export function resultText(
  r: Pick<RosterRow, 'status' | 'passed' | 'score'>,
): { label: string; tone: 'success' | 'danger'; score: string } | null {
  if (r.status !== 'finished' || r.passed === null) return null
  const t = entryStatusText(r)
  if (t.tone === 'neutral') return null
  return { label: t.label, tone: t.tone, score: r.score === null ? '' : `${Math.round(r.score)}%` }
}

export function lastActivityText(row: Pick<RosterRow, 'lastActivity'>): string {
  if (!row.lastActivity) return '—'
  return formatUtc(
    row.lastActivity,
    { hour: '2-digit', minute: '2-digit', second: '2-digit' },
    { label: false },
  )
}

export function endReasonDetail(
  row: Pick<RosterRow, 'endReason' | 'endReasonText'>,
): string | null {
  if (row.endReason === null) return null
  const kind = END_REASON_KIND_LABEL[row.endReason]
  return row.endReasonText ? `End reason: ${kind} — ${row.endReasonText}` : `End reason: ${kind}`
}

/** True when every live code in the roster expires at the same instant. */
export function hasSharedExpiry(
  rows: readonly Pick<RosterRow, 'status' | 'codeExpiresAt'>[],
): boolean {
  const stamps = new Set<string>()
  for (const r of rows)
    if (LIVE_ENTRY_STATUSES.has(r.status) && r.codeExpiresAt) stamps.add(r.codeExpiresAt)
  return stamps.size === 1
}

/** The access code to show; null for staff who were not sent one or a status that hides it. */
export function visibleCode(row: Pick<RosterRow, 'status' | 'code'>): string | null {
  return showsCode(row) ? row.code : null
}

export function codeValidity(
  row: Pick<RosterRow, 'status' | 'codeExpiresAt'>,
  sharedExpiry: boolean,
): string {
  return codeValidityText({ ...row, voidReason: null }, sharedExpiry)
}
