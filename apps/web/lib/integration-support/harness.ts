// The import for app-layer integration tests: `signInAs`, `clearActiveSessions`, and the seed and
// cleanup helpers that packages/db shares.
import { createServerSupabaseClient } from '@repo/db/server'
import type { SupabaseClient } from '@supabase/supabase-js'

// biome-ignore lint/performance/noBarrelFile: test-only aggregation point
export {
  cleanupReferenceData,
  cleanupTestData,
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAuthenticatedClient,
  P,
  type ReferenceIds,
  saveAndFinish,
  seedQuestions,
  seedReferenceData,
} from '@repo/db/test-helpers'

export { fixtureSuffix } from './fixture-suffix'

/**
 * Signs the user in to the cookie jar that vitest.integration.setup.ts mocks: after this, each
 * `createServerSupabaseClient()` runs as that user with real RLS.
 *
 * Call it in the test or in `beforeEach`, NEVER in `beforeAll`: the setup file clears the jar
 * before each test, and the code would then run as anon and read empty results.
 */
export async function signInAs(email: string, password: string): Promise<void> {
  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`signInAs(${email}): ${error.message}`)
  // No error but no session would silently run the code-under-test as anon → confusing
  // RLS-empty failures downstream. Fail loud here instead.
  if (!data.session) throw new Error(`signInAs(${email}): no session created`)
}

/**
 * Soft-deletes the active sessions of the students and returns their number; zero is normal.
 * Call it in `afterEach` when tests start sessions: a student can have one active session
 * (uq_one_active_session_per_student), so a session left by one test makes the next start fail with
 * `another_session_active`.
 */
export async function clearActiveSessions(opts: {
  admin: SupabaseClient
  studentIds: Array<string | undefined>
  label?: string
}): Promise<number> {
  const { admin, label } = opts
  const studentIds = opts.studentIds.filter((id): id is string => id != null)
  if (studentIds.length === 0) return 0
  const { data, error } = await admin
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .in('student_id', studentIds)
    .is('ended_at', null)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`clearActiveSessions: ${error.message}`)
  const count = data?.length ?? 0
  if (count > 0 && label) {
    console.info(`[${label}] cleared ${count} active session(s)`)
  }
  return count
}
