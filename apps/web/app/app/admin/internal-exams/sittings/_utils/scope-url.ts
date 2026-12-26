import { SITTING_SCOPES, type SittingScope, type SittingStatus } from '../types'

export function readScopeParam(value: string | string[] | null | undefined): SittingScope {
  return typeof value === 'string' && (SITTING_SCOPES as readonly string[]).includes(value)
    ? (value as SittingScope)
    : 'upcoming'
}

/**
 * The list scope a sitting appears in. `list_exam_sittings` lists a day-ended sitting by its
 * effective status.
 */
export function sittingListScope(status: SittingStatus, dayEnded: boolean): SittingScope {
  if (status === 'scheduled') return dayEnded ? 'cancelled' : 'upcoming'
  if (status === 'open') return dayEnded ? 'past' : 'open'
  return status === 'closed' ? 'past' : 'cancelled'
}
