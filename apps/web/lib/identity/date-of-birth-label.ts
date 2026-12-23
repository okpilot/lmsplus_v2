import { formatUtc } from '@/lib/utils/format-utc'

type Identity = { role: string; dateOfBirth: string | null; confirmedAt: string | null }

/** What staff still miss about a student's date of birth; null when it is confirmed, and for staff. */
export function dateOfBirthGap({ role, dateOfBirth, confirmedAt }: Identity): string | null {
  if (role !== 'student') return null
  if (!dateOfBirth) return 'No date of birth'
  return confirmedAt ? null : 'Not confirmed'
}

/** ISO calendar date as shown on a screen, for example "04 May 1990". */
export function formatDateOfBirth(isoDate: string): string {
  return formatUtc(isoDate, { day: '2-digit', month: 'short', year: 'numeric' }, { label: false })
}
