import { dateOfBirthText } from '@/lib/identity/date-of-birth-label'
import { loadFailure } from './queries'
import { staffOrLoadFailure } from './staff-or-load-failure'

/** User id to the date of birth line of the list; null = the person needs no line. */
export type BirthDates = Map<string, string | null>

export async function getSittingBirthDates(sittingId: string): Promise<BirthDates> {
  const { supabase } = await staffOrLoadFailure()
  const { data, error } = await supabase.rpc('get_sitting_birth_dates', {
    p_sitting_id: sittingId,
  })
  if (error) loadFailure('dates of birth', error.message)
  return new Map(
    (data ?? []).map((r) => [
      r.user_id,
      dateOfBirthText({
        role: r.role,
        dateOfBirth: r.date_of_birth,
        confirmedAt: r.date_of_birth_confirmed_at,
      }),
    ]),
  )
}
