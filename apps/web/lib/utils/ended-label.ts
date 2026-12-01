import { END_REASONS } from '@repo/db/schema'

export type EndReason = (typeof END_REASONS)[number]

export const ENDED_BY_INVIGILATOR = 'Ended by invigilator'

export const END_REASON_KIND_LABEL: Record<EndReason, string> = {
  misconduct: 'Misconduct',
  technical: 'Technical or medical',
}

export function toEndReason(v: unknown): EndReason | null {
  return END_REASONS.find((reason) => reason === v) ?? null
}

/** Label and tone of a voided session: a misconduct end is never "Voided". */
export function endedStatus(
  endReason: EndReason | null,
  fallback: string,
): { label: string; tone: 'neutral' | 'danger' } {
  if (endReason === 'misconduct') return { label: ENDED_BY_INVIGILATOR, tone: 'danger' }
  return { label: fallback, tone: 'neutral' }
}
