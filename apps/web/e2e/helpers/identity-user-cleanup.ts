import { getAdminClient } from './supabase'

/** Email prefix of the students that `admin-identity-step.spec.ts` creates. */
export const E2E_IDENTITY_EMAIL_PREFIX = 'e2e-identity-'

/** Soft-deletes the live rows of one table. Returns an error text, or null. */
async function softDelete(table: 'user_identity_changes' | 'users', ids: string[]) {
  const column = table === 'users' ? 'id' : 'user_id'
  try {
    const { data, error } = await getAdminClient()
      .from(table)
      .update({ deleted_at: new Date().toISOString() })
      .in(column, ids)
      .is('deleted_at', null)
      .select('id')
    if (error) return `${table}: ${error.message}`
    // A test that stops early can leave no change rows; each selected user row must be updated.
    if (table === 'users' && data?.length !== ids.length) {
      return `users: ${data?.length ?? 0} of ${ids.length} rows updated`
    }
    return null
  } catch (e) {
    return `${table}: ${e instanceof Error ? e.message : String(e)}`
  }
}

/** Soft-deletes the marked users with their identity changes, then throws the collected errors. */
export async function cleanupIdentityUsers(): Promise<void> {
  const { data, error } = await getAdminClient()
    .from('users')
    .select('id')
    .like('email', `${E2E_IDENTITY_EMAIL_PREFIX}%`)
    .is('deleted_at', null)
  if (error) throw new Error(`cleanupIdentityUsers: ${error.message}`)
  const ids = (data ?? []).map((row) => row.id as string)
  if (ids.length === 0) return

  const errors: string[] = []
  for (const table of ['user_identity_changes', 'users'] as const) {
    const failure = await softDelete(table, ids)
    if (failure) errors.push(failure)
  }
  if (errors.length > 0) throw new Error(`cleanupIdentityUsers: ${errors.join('; ')}`)
}
