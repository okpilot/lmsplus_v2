import { END_REASONS } from '@repo/db/schema'

export type EndReason = (typeof END_REASONS)[number]

/** Mirrors CHECK `quiz_sessions_end_actor_chk` (migration 20261130000890). */
export const END_ACTORS = ['invigilator', 'admin'] as const
export type EndActor = (typeof END_ACTORS)[number]

export type EndInfo = { reason: EndReason; actor: EndActor }

export const ENDED_BY_INVIGILATOR = 'Ended by invigilator'
export const ENDED_BY_ADMINISTRATOR = 'Ended by administrator'

export const END_REASON_KIND_LABEL: Record<EndReason, string> = {
  misconduct: 'Misconduct',
  technical: 'Technical or medical',
}

export function endReasonDetail(endReason: EndReason | null, text: string | null): string | null {
  if (endReason === null) return null
  const kind = END_REASON_KIND_LABEL[endReason]
  return text ? `End reason: ${kind} — ${text}` : `End reason: ${kind}`
}

export function toEndReason(v: unknown): EndReason | null {
  return END_REASONS.find((reason) => reason === v) ?? null
}

export function toEndActor(v: unknown): EndActor | null {
  return END_ACTORS.find((actor) => actor === v) ?? null
}

/** Null when the reason is null/unknown; an unknown actor reads as 'invigilator'. */
export function toEndInfo(reason: unknown, actor: unknown): EndInfo | null {
  const r = toEndReason(reason)
  if (!r) return null
  return { reason: r, actor: toEndActor(actor) ?? 'invigilator' }
}

/** Misconduct label naming who ended the attempt. */
export function endedByLabel(actor: EndActor | null): string {
  return actor === 'admin' ? ENDED_BY_ADMINISTRATOR : ENDED_BY_INVIGILATOR
}

/** Label and tone of a voided session: a misconduct end is never "Voided". */
export function endedStatus(
  endedBy: EndInfo | null,
  fallback: string,
): { label: string; tone: 'neutral' | 'danger' } {
  if (endedBy?.reason === 'misconduct') {
    return { label: endedByLabel(endedBy.actor), tone: 'danger' }
  }
  return { label: fallback, tone: 'neutral' }
}
