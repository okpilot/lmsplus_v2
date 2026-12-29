/**
 * Seed a test student user for local development.
 * Creates an auth user + users table row.
 *
 * Usage: cd apps/web && npx tsx scripts/seed-test-user.ts
 */

import { enrolStudent } from '@repo/db/enrol-students'
import { TEST_IDENTITY } from '@repo/db/test-identity'
import { findAuthUserIdByEmail } from './find-auth-user'
import { createLocalClient } from './local-client'

const TEST_EMAIL = 'pilot.oleksandr@proton.me'

async function main() {
  const admin = createLocalClient()

  console.log(`Seeding test user: ${TEST_EMAIL}`)

  // 1. Check if auth user already exists
  const existingId = await findAuthUserIdByEmail(admin, TEST_EMAIL)

  let authUserId: string

  if (existingId) {
    console.log(`Auth user already exists: ${existingId}`)
    authUserId = existingId
  } else {
    // Create auth user with a known password for dev (magic link still works)
    const { data: newUser, error: createErr } = await admin.auth.admin.createUser({
      email: TEST_EMAIL,
      email_confirm: true,
    })
    if (createErr) throw new Error(`Failed to create auth user: ${createErr.message}`)
    authUserId = newUser.user.id
    console.log(`Created auth user: ${authUserId}`)
  }

  // 2. Get the org (Egmont Aviation — created by import script)
  const { data: org } = await admin
    .from('organizations')
    .select('id, name')
    .eq('slug', 'egmont-aviation')
    .single()

  if (!org) {
    throw new Error(
      'Organization "Egmont Aviation" not found. Run the import script first to bootstrap data.',
    )
  }
  console.log(`Organization: ${org.name} (${org.id})`)

  // 3. Upsert user row in public.users table
  const { error: upsertErr } = await admin.from('users').upsert(
    {
      id: authUserId,
      organization_id: org.id,
      email: TEST_EMAIL,
      full_name: 'Oleksandr (Test Student)',
      role: 'student',
      ...TEST_IDENTITY,
    },
    { onConflict: 'id' },
  )

  if (upsertErr) throw new Error(`Failed to upsert user: ${upsertErr.message}`)
  await enrolStudent(admin, { userId: authUserId, orgId: org.id })
  console.log(`User row upserted: ${TEST_EMAIL} → role: student, org: ${org.name}`)

  console.log('\nDone! You can now sign in at http://localhost:3000 with this email.')
  console.log('Supabase will send a magic link to your inbox.')
}

main().catch((err) => {
  console.error('Seed failed:', err.message)
  process.exit(1)
})
