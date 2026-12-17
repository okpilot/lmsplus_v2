import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { resetPasswordIfDrifted } from './auth-users'
import { ensureConsentRecords, getAdminClient } from './supabase'

export const INSTRUCTOR_TEST_EMAIL = 'e2e-instructor@lmsplus.local'
export const INSTRUCTOR_TEST_PASSWORD = 'e2e-instructor-password-2026!'

/** Ensure the instructor E2E user exists (role instructor, org egmont-aviation) with consent records. */
export async function ensureInstructorTestUser() {
  const admin = getAdminClient()

  const { data: org, error: orgError } = await admin
    .from('organizations')
    .select('id')
    .eq('slug', 'egmont-aviation')
    .single()
  if (orgError || !org) {
    throw new Error(
      orgError
        ? `ensureInstructorTestUser org query: ${orgError.message}`
        : 'Egmont Aviation org not found — run: npx tsx scripts/seed-e2e.ts',
    )
  }

  const { data: userRow, error: userError } = await admin
    .from('users')
    .select('id, organization_id, role')
    .eq('email', INSTRUCTOR_TEST_EMAIL)
    .single()

  if (userRow) {
    await resetPasswordIfDrifted(admin, {
      id: userRow.id,
      email: INSTRUCTOR_TEST_EMAIL,
      password: INSTRUCTOR_TEST_PASSWORD,
      tag: 'ensureInstructorTestUser',
    })
    if (userRow.role !== 'instructor' || userRow.organization_id !== org.id) {
      const { error: updateError } = await admin
        .from('users')
        .update({ role: 'instructor', organization_id: org.id })
        .eq('id', userRow.id)
      if (updateError)
        throw new Error(`ensureInstructorTestUser update role/org: ${updateError.message}`)
    }
    await ensureConsentRecords(admin, userRow.id)
    return { orgId: org.id, userId: userRow.id }
  }

  if (userError && userError.code !== 'PGRST116') {
    throw new Error(`ensureInstructorTestUser user lookup: ${userError.message}`)
  }

  const { data: authData, error: authError } = await admin.auth.admin.createUser({
    email: INSTRUCTOR_TEST_EMAIL,
    password: INSTRUCTOR_TEST_PASSWORD,
    email_confirm: true,
  })
  if (authError) throw new Error(`ensureInstructorTestUser auth: ${authError.message}`)
  const userId = authData.user.id

  const { error: insertError } = await admin.from('users').insert({
    id: userId,
    organization_id: org.id,
    email: INSTRUCTOR_TEST_EMAIL,
    full_name: 'E2E Instructor User',
    role: 'instructor',
  })
  if (insertError) {
    const { error: rollbackError } = await admin.auth.admin.deleteUser(userId)
    throw new Error(
      `ensureInstructorTestUser insert: ${insertError.message}${rollbackError ? ` (rollback also failed: ${rollbackError.message})` : ''}`,
    )
  }

  await ensureConsentRecords(admin, userId)
  return { orgId: org.id, userId }
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const SUPABASE_ANON_KEY_ENV = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!SUPABASE_ANON_KEY_ENV)
  throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required for E2E tests')
const SUPABASE_ANON_KEY: string = SUPABASE_ANON_KEY_ENV

/** Ephemeral, non-persisting client signed in as the E2E instructor (call `ensureInstructorTestUser` first). */
export async function signInAsInstructorClient(): Promise<SupabaseClient> {
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error } = await client.auth.signInWithPassword({
    email: INSTRUCTOR_TEST_EMAIL,
    password: INSTRUCTOR_TEST_PASSWORD,
  })
  if (error) throw new Error(`signInAsInstructorClient: ${error.message}`)
  return client
}
