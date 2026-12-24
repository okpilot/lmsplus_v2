import type { SupabaseClient } from '@supabase/supabase-js'

/** A confirmed date of birth for a seeded student, so that `/app` opens without the identity step. */
export const TEST_IDENTITY = {
  date_of_birth: '1990-01-01',
  date_of_birth_confirmed_at: '2026-01-01T00:00:00.000Z',
} as const

/** Service-role helper for seeds and tests: confirms the identity of a student who may exist already. */
export async function confirmTestIdentity(admin: SupabaseClient, userId: string): Promise<void> {
  const { error } = await admin.from('users').update(TEST_IDENTITY).eq('id', userId)
  if (error) throw new Error(`confirmTestIdentity: ${error.message}`)
}
