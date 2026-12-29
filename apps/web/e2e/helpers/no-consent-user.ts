import { enrolStudent } from '@repo/db/enrol-students'
import { confirmTestIdentity } from '@repo/db/test-identity'
import { findAuthUserByEmail } from './auth-users'
import { getAdminClient } from './supabase'

type NoConsentUser = {
  email: string
  password: string
  fullName: string
  /** No stored date of birth: the identity step comes after consent. */
  withoutDateOfBirth?: boolean
}

/**
 * Creates (or resets) a student in the Egmont Aviation org WITHOUT consent
 * records, so the consent gate fires on the next login. Returns the user id.
 */
export async function ensureNoConsentUser(user: NoConsentUser): Promise<string> {
  const admin = getAdminClient()
  const { data: org, error: orgError } = await admin
    .from('organizations')
    .select('id')
    .eq('slug', 'egmont-aviation')
    .single()
  if (orgError || !org) throw new Error(`ensureNoConsentUser org lookup: ${orgError?.message}`)

  const userId = await upsertAuthUser(admin, user)
  await upsertPublicUser(admin, { userId, orgId: org.id, user })
  if (user.withoutDateOfBirth) await clearIdentity(admin, userId)
  else await confirmTestIdentity(admin, userId)
  await enrolStudent(admin, { userId, orgId: org.id })
  return userId
}

export async function deleteConsents(
  admin: ReturnType<typeof getAdminClient>,
  userId: string,
  label: string,
): Promise<void> {
  const { error } = await admin.from('user_consents').delete().eq('user_id', userId).select('id')
  if (error) throw new Error(`${label}: ${error.message}`)
}

/** The person has accepted only terms v1.0 with notice v1.0, the pair before the current one. */
export async function acceptOnlyPreviousDocuments(
  admin: ReturnType<typeof getAdminClient>,
  userId: string,
): Promise<void> {
  await deleteConsents(admin, userId, 'acceptOnlyPreviousDocuments delete')
  const { error } = await admin.from('user_consents').insert(
    ['terms_of_service', 'privacy_policy'].map((document_type) => ({
      user_id: userId,
      document_type,
      document_version: 'v1.0',
      accepted: true,
    })),
  )
  if (error) throw new Error(`acceptOnlyPreviousDocuments insert: ${error.message}`)
}

async function clearIdentity(
  admin: ReturnType<typeof getAdminClient>,
  userId: string,
): Promise<void> {
  const { error } = await admin
    .from('users')
    .update({ date_of_birth: null, date_of_birth_confirmed_at: null })
    .eq('id', userId)
  if (error) throw new Error(`ensureNoConsentUser clear identity: ${error.message}`)
}

async function upsertAuthUser(
  admin: ReturnType<typeof getAdminClient>,
  user: NoConsentUser,
): Promise<string> {
  const existing = await findAuthUserByEmail(admin, user.email)

  if (!existing) {
    const { data, error } = await admin.auth.admin.createUser({
      email: user.email,
      password: user.password,
      email_confirm: true,
    })
    if (error) throw new Error(`ensureNoConsentUser auth: ${error.message}`)
    return data.user.id
  }

  const { error: resetError } = await admin.auth.admin.updateUserById(existing.id, {
    password: user.password,
  })
  if (resetError) throw new Error(`ensureNoConsentUser reset password: ${resetError.message}`)
  // Remove any existing consent records so the gate fires on every run
  await deleteConsents(admin, existing.id, 'ensureNoConsentUser clear consents')
  return existing.id
}

async function upsertPublicUser(
  admin: ReturnType<typeof getAdminClient>,
  opts: { userId: string; orgId: string; user: NoConsentUser },
): Promise<void> {
  const { userId, orgId, user } = opts
  const { data: userRow, error: userRowError } = await admin
    .from('users')
    .select('id, organization_id')
    .eq('id', userId)
    .single()
  if (userRowError && userRowError.code !== 'PGRST116') {
    throw new Error(`ensureNoConsentUser user lookup: ${userRowError.message}`)
  }

  if (!userRow) {
    const { error } = await admin.from('users').insert({
      id: userId,
      organization_id: orgId,
      email: user.email,
      full_name: user.fullName,
      role: 'student',
    })
    if (error) throw new Error(`ensureNoConsentUser public: ${error.message}`)
  } else if (userRow.organization_id !== orgId) {
    const { error } = await admin.from('users').update({ organization_id: orgId }).eq('id', userId)
    if (error) throw new Error(`ensureNoConsentUser update org: ${error.message}`)
  }
}

/**
 * afterAll cleanup: deletes the user's consent records (accumulated — they WOULD
 * leak into the next run), then best-effort deletes the auth user. That delete
 * cannot fully succeed: immutable audit_events FK references (security rule 5)
 * pin the user, and the email is reused across runs, so a lingering user is not
 * a cross-spec state leak.
 */
export async function removeNoConsentUser(email: string): Promise<void> {
  const admin = getAdminClient()
  const errors: string[] = []

  let authUser: { id: string; email?: string } | undefined
  try {
    authUser = await findAuthUserByEmail(admin, email)
    if (!authUser) console.warn('[afterAll] no-consent user not found:', email)
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e))
  }

  if (authUser) {
    try {
      await deleteConsents(admin, authUser.id, 'afterAll delete consent records')
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    const changes = await admin.from('user_identity_changes').delete().eq('user_id', authUser.id)
    if (changes.error) errors.push(`afterAll delete identity changes: ${changes.error.message}`)
    const { error: deleteUserError } = await admin.auth.admin.deleteUser(authUser.id)
    if (deleteUserError) {
      console.error('[afterAll] best-effort auth-user delete failed:', deleteUserError.message)
    }
  }

  if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
}
