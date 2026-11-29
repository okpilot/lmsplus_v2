import { formatUtc } from '@/lib/utils/format-utc'
import { entryStatusText } from '../../admin/internal-exams/sittings/_utils/entry-text'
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
