import { formatUtc } from '@/lib/utils/format-utc'
import type { AvailableInternalExam } from '../queries'

type SittingStatus = NonNullable<AvailableInternalExam['sitting']>['status']

/** A sitting is startable only while it is open and the student is admitted. */
export function canStart(status: SittingStatus | null | undefined, admitted: boolean): boolean {
  return status === 'open' && admitted
}

/** The sitting date, or null when it cannot be parsed — never the words "Invalid Date". */
export function sittingWhen(iso: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return formatUtc(d, { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * `scheduled` and `open` are the only statuses reachable here: `list_my_active_internal_exam_codes`
 * (mig 20261129000300) needs a live `exam_sittings` row and `voided_at IS NULL`, and close and
 * cancel both void every unused code first (`private.void_unused_sitting_codes`). Anything else
 * takes the fallback rather than naming a state this path cannot produce.
 */
export function sittingHint(status: SittingStatus | null | undefined, admitted: boolean): string {
  if (status === 'open') {
    return admitted
      ? 'Works while the sitting is open.'
      : 'Waiting for your invigilator to admit you. This page updates by itself.'
  }
  if (status === 'scheduled') return 'Opens when your invigilator starts the sitting.'
  return 'Ask your invigilator about this sitting.'
}
