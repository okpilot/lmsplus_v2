import { formatUtc } from '@/lib/utils/format-utc'

type Identity = { role: string; dateOfBirth: string | null; confirmedAt: string | null }

/** What staff still miss about a student's date of birth; null when it is confirmed, and for staff. */
export function dateOfBirthGap({ role, dateOfBirth, confirmedAt }: Identity): string | null {
  if (role !== 'student') return null
  if (!dateOfBirth) return 'No date of birth'
  return confirmedAt ? null : 'Not confirmed'
}

/** The date of birth line that staff see; null when there is nothing to say, as for staff without a date. */
export function dateOfBirthText(identity: Identity): string | null {
  const gap = dateOfBirthGap(identity)
  if (!identity.dateOfBirth) return gap
  const date = `Date of birth: ${formatDateOfBirth(identity.dateOfBirth)}`
  return gap ? `${date} · ${gap}` : date
}

/** ISO calendar date as shown on a screen, for example "04 May 1990". */
export function formatDateOfBirth(isoDate: string): string {
  return formatUtc(isoDate, { day: '2-digit', month: 'short', year: 'numeric' }, { label: false })
}
