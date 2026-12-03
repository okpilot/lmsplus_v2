import { END_REASON_KIND_LABEL } from '@/lib/utils/ended-label'
import { formatUtc } from '@/lib/utils/format-utc'
import {
  codeValidityText,
  entryStatusText,
  showsCode,
  showsCodeStatus,
} from '../../admin/internal-exams/sittings/_utils/entry-text'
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

/** The access code to show; null when the RPC withholds it (non-admin, voided, expired unconsumed) or the status hides it. */
export function visibleCode(row: Pick<RosterRow, 'status' | 'code'>): string | null {
  return showsCode(row) ? row.code : null
}

export function codeValidity(row: Pick<RosterRow, 'status' | 'codeExpiresAt'>): string {
  return codeValidityText({ ...row, voidReason: null }, false)
}

/** Validity caption for the detail row; a voided row's status cell already says so. */
export function validityCaption(row: Pick<RosterRow, 'status' | 'codeExpiresAt'>): string {
  return row.status === 'voided' ? '' : codeValidity(row)
}

/** True when the code was emailed and its status shows a code (waiting, ready, running, finished). */
export function showsSentMarker(row: Pick<RosterRow, 'status' | 'codeEmailedAt'>): boolean {
  return row.codeEmailedAt !== null && showsCodeStatus(row.status)
}
