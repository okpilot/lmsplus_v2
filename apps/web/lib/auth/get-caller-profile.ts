import { createServerSupabaseClient } from '@repo/db/server'
import { cache } from 'react'

export type CallerProfile = {
  full_name: string | null
  email: string
  role: string
  organization_id: string
  created_at: string
  date_of_birth: string | null
  date_of_birth_confirmed_at: string | null
}

// Everything that reads the caller's profile in one render shares this read. `cache()` works only
// in a render: each Server Action call reads again.
// `users_select` already limits the read to the caller's own live row. `.is('deleted_at', null)`
// stays as a second check: some actions behind requireAdmin (softDeleteQuestion) write with the
// service role, so no other policy stops a deleted admin there.
export const getCallerProfile = cache(async (userId: string) => {
  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase
    .from('users')
    .select(
      'full_name, email, role, organization_id, created_at, date_of_birth, date_of_birth_confirmed_at',
    )
    .eq('id', userId)
    .is('deleted_at', null)
    .maybeSingle<CallerProfile>()
  return { data, error }
})
