import { getAdminClient } from './supabase'

/** Email prefix of the students that `admin-students.spec.ts` creates. */
export const E2E_STUDENT_EMAIL_PREFIX = 'e2e-student-mgmt-'

/** Returns one error text for each user that was not deleted. */
async function deleteUsers(ids: string[]): Promise<string[]> {
  const admin = getAdminClient()
  const errors: string[] = []
  for (const id of ids) {
    try {
      const { error } = await admin.auth.admin.deleteUser(id)
      if (error) throw new Error(error.message)
    } catch (e) {
      errors.push(`${id}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return errors
}

/** Deletes the marked students with their identity changes, then throws the collected errors. */
export async function cleanupE2eStudents(): Promise<void> {
  const admin = getAdminClient()
  const { data: rows, error: findErr } = await admin
    .from('users')
    .select('id')
    .like('email', `${E2E_STUDENT_EMAIL_PREFIX}%`)
  if (findErr) throw new Error(`cleanupE2eStudents: ${findErr.message}`)
  const ids = (rows ?? []).map((row) => row.id)
  if (ids.length === 0) return

  const errors: string[] = []
  try {
    const { error } = await admin
      .from('user_identity_changes')
      .delete()
      .in('user_id', ids)
      .select('id')
    if (error) throw new Error(error.message)
  } catch (e) {
    errors.push(`changes: ${e instanceof Error ? e.message : String(e)}`)
  }

  errors.push(...(await deleteUsers(ids)))
  if (errors.length > 0) throw new Error(`cleanupE2eStudents ${errors.join('; ')}`)
}
