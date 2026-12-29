import type { EmailCodesResult } from '../actions/email-sitting-codes'
import type { IssueCounts } from '../actions/issue-sitting-codes'
import { plural } from './plural'

/** One banner shown at a time; its tone follows the outcome. */
export type ResultBannerData = {
  tone: 'success' | 'caution' | 'danger'
  title: string
  detail?: string
  /** Extra lines under the detail (Add exams skips); a banner shows at most 50. */
  lines?: string[]
}

function notStartedLine(entries: number, students: number): string {
  if (entries === 0) return ''
  const counts = `${plural(entries, 'exam')} (${plural(students, 'student')})`
  return entries === 1
    ? `${counts} has not started: it will be marked absent and its code voided.`
    : `${counts} have not started: they will be marked absent and their codes voided.`
}

/** Shown beside a disabled Close button. */
export function stillWritingText(running: number): string {
  return `${plural(running, 'student')} ${running === 1 ? 'is' : 'are'} still writing.`
}

export function closeConfirmText(s: {
  entriesNotStarted: number
  studentsNotStarted: number
}): string {
  return [
    notStartedLine(s.entriesNotStarted, s.studentsNotStarted),
    'A closed sitting cannot be reopened.',
  ]
    .filter(Boolean)
    .join(' ')
}

export const START_CONFIRM_TEXT =
  'Candidates can start with their codes until you close the sitting or the day ends (UTC).'
export const CANCEL_CONFIRM_TEXT =
  'Unused codes are voided. A cancelled sitting cannot be restored. Students who were emailed a code get a cancellation notice.'

/** Why a single-entry issue produced no code. */
export function issueSkipText(
  d: Pick<
    IssueCounts,
    | 'skippedAlreadyIssued'
    | 'skippedAttemptTaken'
    | 'skippedDeactivated'
    | 'skippedNoConfig'
    | 'skippedNotEnrolled'
    | 'skippedPassed'
  >,
): string {
  const reasons = [
    d.skippedAlreadyIssued > 0 ? 'already has a code' : '',
    d.skippedAttemptTaken > 0 ? 'attempt already taken' : '',
    d.skippedPassed > 0 ? 'already passed' : '',
    d.skippedNotEnrolled > 0 ? 'no longer enrolled' : '',
    d.skippedDeactivated > 0 ? 'deactivated' : '',
    d.skippedNoConfig > 0 ? 'exam disabled' : '',
  ].filter(Boolean)
  return reasons.length > 0 ? `Skipped: ${reasons.join(', ')}.` : ''
}

const FAILED_LISTED = 5

function failedNames(
  failed: readonly { studentName: string | null; subjectName?: string }[],
): string {
  const listed = failed
    .slice(0, FAILED_LISTED)
    .map((f) => `${f.studentName ?? 'Unknown'}${f.subjectName ? ` (${f.subjectName})` : ''}`)
    .join(', ')
  const more = failed.length - FAILED_LISTED
  return more > 0 ? `${listed}, and ${more} more` : listed
}

/** Result of the bulk Email codes: `Emailed N`, then a line per failure, skip and unrecorded send. */
export function emailCodesBanner(d: EmailCodesResult): ResultBannerData {
  const lines = [
    d.failed.length > 0 ? `Failed ${d.failed.length}: ${failedNames(d.failed)}` : '',
    d.skipped > 0 ? `Skipped ${d.skipped} (no email or deactivated)` : '',
    d.unrecorded > 0 ? `${d.unrecorded} sent but not recorded` : '',
  ].filter(Boolean)
  return {
    tone: d.failed.length > 0 || d.unrecorded > 0 ? 'caution' : 'success',
    title: `Emailed ${d.sent}`,
    ...(lines.length > 0 ? { lines } : {}),
  }
}

type NoticeCounts = {
  sent: number
  failed: readonly { studentName: string | null; subjectName?: string }[]
  unrecorded?: number
  error?: boolean
}

function unrecordedLine(n: number): string {
  if (n === 0) return ''
  return `${n} sent but not recorded. Press Send notices to record ${n === 1 ? 'it' : 'them'}. A student may get the notice twice.`
}

/** Result of Send notices: `Sent N · Failed M`, then the failed names. */
export function sendNoticesBanner(
  d: NoticeCounts & { skipped: number; unrecorded: number },
): ResultBannerData {
  const lines = [
    d.failed.length > 0 ? `Failed: ${failedNames(d.failed)}. Send notices tries them again.` : '',
    d.skipped > 0 ? `Skipped ${d.skipped} (no email or deactivated)` : '',
    unrecordedLine(d.unrecorded),
    d.error ? 'Some notices could not be sent. Try Send notices again.' : '',
  ].filter(Boolean)
  return {
    tone: d.failed.length > 0 || d.unrecorded > 0 || d.error ? 'caution' : 'success',
    title: d.failed.length > 0 ? `Sent ${d.sent} · Failed ${d.failed.length}` : `Sent ${d.sent}`,
    ...(lines.length > 0 ? { lines } : {}),
  }
}

/** Result of Cancel sitting: voided codes, notices sent, failed names. */
export function cancelledBanner(codesVoided: number, notices?: NoticeCounts): ResultBannerData {
  const sent = notices && notices.sent > 0 ? ` ${plural(notices.sent, 'notice')} sent.` : ''
  const detail = `${plural(codesVoided, 'code')} voided.${sent}`
  const extra = [
    unrecordedLine(notices?.unrecorded ?? 0),
    notices?.error ? 'Notices could not be sent. Use Send notices.' : '',
  ].filter(Boolean)
  if (!notices || (notices.failed.length === 0 && extra.length === 0)) {
    return { tone: 'success', title: 'Sitting cancelled.', detail }
  }
  if (notices.failed.length === 0) {
    return { tone: 'caution', title: 'Sitting cancelled.', detail: [detail, ...extra].join(' ') }
  }
  return {
    tone: 'caution',
    title: `Sitting cancelled. Notice failed for ${failedNames(notices.failed)}.`,
    detail: [detail, 'Failed notices stay pending: use Send notices.', ...extra].join(' '),
  }
}

/** Result of saving sitting details; the change notice outcome rides along. */
export function detailsSavedBanner(notices?: NoticeCounts): ResultBannerData {
  const sent =
    notices && notices.sent > 0
      ? `Change notice sent to ${plural(notices.sent, 'student')}`
      : undefined
  if (notices?.error) {
    return {
      tone: 'caution',
      title: 'Details saved. Change notice could not be sent. Use Resend code on their exams.',
      ...(sent ? { detail: sent } : {}),
    }
  }
  if (notices && notices.failed.length > 0) {
    return {
      tone: 'caution',
      title: `Details saved. Change notice failed for ${failedNames(notices.failed)}. Use Resend code on their exams (the code email carries the new time).`,
      ...(sent ? { detail: sent } : {}),
    }
  }
  return { tone: 'success', title: 'Details saved.', ...(sent ? { detail: sent } : {}) }
}
