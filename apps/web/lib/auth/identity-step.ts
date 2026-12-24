import { createServerSupabaseClient } from '@repo/db/server'

/**
 * The answer of `get_identity_step`: 'step' = the student has to confirm name and date of birth,
 * 'exam' = not now, 'done' = nothing to do, null = no live profile. Throws when the call fails.
 */
export async function readIdentityStep(): Promise<string | null> {
  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase.rpc('get_identity_step')
  if (error) throw new Error(error.message)
  return data
}
