import type { RESERVED_VOID_REASONS } from '@repo/db/schema'
import { endedByLabel, toEndInfo } from '@/lib/utils/ended-label'
import { type EntryStatus, LIVE_ENTRY_STATUSES, type RosterEntry } from '../types'
import { formatTitleDate } from './format-dates'

export const ENTRY_STATUS_LABEL: Record<EntryStatus, string> = {
  no_code: 'No code',
  waiting: 'Waiting for start',
  ready: 'Ready',
  expired: 'Expired',
  voided: 'Voided',
  voided_attempt: 'Attempt voided',
  running: 'Running',
  finished: 'Finished',
  absent: 'Absent',
  discarded: 'Attempt discarded',
}

// Typed on RESERVED_VOID_REASONS so a seventh reserved reason fails tsc until it is labelled.
const VOID_REASON_LABEL: Record<(typeof RESERVED_VOID_REASONS)[number], string> = {
  sitting_closed: 'sitting closed',
  sitting_cancelled: 'sitting cancelled',
  reissued_after_expiry: 're-issued after expiry',
  entry_removed: 'exam removed',
  passed_elsewhere: 'passed elsewhere',
  attempt_ended_technical: 'ended for a technical or medical reason',
}

const SHOWS_CODE: ReadonlySet<EntryStatus> = new Set(['waiting', 'ready', 'running', 'finished'])

export type EntryStatusText = { label: string; tone: 'neutral' | 'success' | 'danger' }

/** Passed / Failed for a graded attempt, the status label otherwise. */
export function entryStatusText(
  e: Pick<RosterEntry, 'status' | 'passed'> & Partial<Pick<RosterEntry, 'endReason' | 'endActor'>>,
): EntryStatusText {
  if (e.status === 'finished' && e.passed !== null) {
    return e.passed ? { label: 'Passed', tone: 'success' } : { label: 'Failed', tone: 'danger' }
  }
  if (e.status === 'voided_attempt') {
    const info = toEndInfo(e.endReason, e.endActor)
    if (info?.reason === 'misconduct') return { label: endedByLabel(info.actor), tone: 'danger' }
    if (info?.reason === 'technical') return { label: 'Voided · technical', tone: 'neutral' }
  }
  return { label: ENTRY_STATUS_LABEL[e.status], tone: 'neutral' }
}

/** Statuses whose row may show a code. */
export function showsCodeStatus(status: EntryStatus): boolean {
  return SHOWS_CODE.has(status)
}

/** The code is shown only for these statuses, and only when the roster returned one. */
export function showsCode(e: Pick<RosterEntry, 'status' | 'code'>): boolean {
  return e.code !== null && showsCodeStatus(e.status)
}

function attemptText(e: RosterEntry): string {
  const n = e.attemptNumber ? `Attempt ${e.attemptNumber}` : ''
  if (e.status === 'running') {
    const started = e.sessionStartedAt ? `Started ${formatTitleDate(e.sessionStartedAt)}` : ''
    return [n, started].filter(Boolean).join(' · ')
  }
  if (e.status === 'finished') {
    const score = e.score === null ? '' : `${Math.round(e.score)}%`
    return [n, score].filter(Boolean).join(' · ')
  }
  if (e.status === 'voided_attempt') return n
  return ''
}

/** Caption text for a code's state: void reason, expiry, or validity. Empty when nothing to say. */
export function codeValidityText(
  e: Pick<RosterEntry, 'status' | 'codeExpiresAt' | 'voidReason'>,
  sharedExpiry: boolean,
): string {
  if (e.status === 'voided') {
    const why = e.voidReason
      ? Object.hasOwn(VOID_REASON_LABEL, e.voidReason)
        ? VOID_REASON_LABEL[e.voidReason as keyof typeof VOID_REASON_LABEL]
        : e.voidReason
      : ''
    return why ? `Voided: ${why}` : 'Voided'
  }
  if (!e.codeExpiresAt) return ''
  if (e.status === 'expired') return `Expired ${formatTitleDate(e.codeExpiresAt)}`
  if (LIVE_ENTRY_STATUSES.has(e.status) && !sharedExpiry) {
    return `Valid until ${formatTitleDate(e.codeExpiresAt)}`
  }
  return ''
}

/** Caption facts of an exam row joined with " · ". No email text until 2c. */
export function entryFacts(e: RosterEntry, opts: Readonly<{ sharedExpiry: boolean }>): string {
  return [
    attemptText(e),
    codeValidityText(e, opts.sharedExpiry),
    e.status === 'absent' ? 'Did not start' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
