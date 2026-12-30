// App-layer integration tier (#925) — toggleStudentStatus against real Postgres.
//
// toggle-student-status-mutations.ts writes through the service-role adminClient
// to set / clear deleted_at on the `users` table. That client is load-bearing:
// an RLS (authenticated) client cannot express this write at all — though for
// different reasons than the `questions` case in #815, which fails on
// post-update row visibility. On `users` it is blocked three layers earlier:
//   1. mig 20260606000006 REVOKEs blanket UPDATE on public.users from
//      `authenticated` and re-GRANTs only UPDATE (full_name) — a deleted_at
//      write is rejected at the privilege layer, before RLS is evaluated.
//   2. `users_update_own` (mig 20260326000056) is USING (id = auth.uid() AND
//      deleted_at IS NULL), so an admin targeting a STUDENT's row matches zero
//      rows — a silent no-op rather than an error.
//   3. `trg_protect_users_sensitive_columns` (mig 20260316000041) raises for any
//      non-service-role change to deleted_at.
// Note there is no `tenant_isolation` policy on `users`; the one in the initial
// schema was dropped (migs 20260311000004, 20260312000012) for infinite
// recursion. The live policies are `users_select` and `users_update_own`.
//
// Same CLASS of trap as #815, and the same reason it needs this tier: the
// co-located unit test mocks adminClient and would pass even if
// applyStatusChange regressed to the RLS client, while every real deactivation
// silently failed in production.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireAdmin } from '@/lib/auth/require-admin'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  getAuthenticatedClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { toggleStudentStatus } from './toggle-student-status'
import { deactivateStudent } from './toggle-student-status-mutations'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'

// Optional on purpose: beforeAll can fail partway, and afterAll still runs —
// guarding each teardown on its own id keeps a partial setup from throwing on
// an undefined id or skipping cleanup that DID need to happen.
let orgAId: string | undefined
let orgBId: string | undefined
let adminAId: string | undefined
let adminBId: string | undefined
/** A second admin of the student's organisation. */
let adminCId: string | undefined
/** The student whose lifecycle the tests exercise. */
let studentId: string
/** The student that two admins deactivate at once. */
let racedId: string | undefined
/** A sign-in of the student from before the deactivation. */
let oldSignIn: Awaited<ReturnType<typeof getAuthenticatedClient>>

const adminAEmail = `int-tss-admin-a-${suffix}@test.local`
const adminBEmail = `int-tss-admin-b-${suffix}@test.local`
const adminCEmail = `int-tss-admin-c-${suffix}@test.local`
const studentEmail = `int-tss-student-${suffix}@test.local`
const racedEmail = `int-tss-raced-${suffix}@test.local`

const NOT_FINISHED =
  'The deactivation is not finished. The person may already be blocked. Try again.'

const ENDED = { status: 401, error: { code: 'sign_in_ended', message: 'not_authenticated' } }

const readOwnRow = (client: Awaited<ReturnType<typeof getAuthenticatedClient>>) =>
  client.from('users').select('id').eq('id', studentId)

/**
 * Service-role read for post-action assertions.
 * Once deleted_at is set, the row is invisible to any RLS client (that is the
 * whole bug being guarded here), so state checks must bypass RLS.
 */
async function readUser(id: string) {
  const { data, error } = await admin
    .from('users')
    .select('id, deleted_at, deleted_by')
    .eq('id', id)
    .single<{ id: string; deleted_at: string | null; deleted_by: string | null }>()
  if (error) throw new Error(`readUser(${id}): ${error.message}`)
  return data
}

async function countDeactivationEvents(id: string): Promise<number> {
  const { data, error } = await admin
    .from('audit_events')
    .select('id')
    .eq('resource_id', id)
    .eq('event_type', 'user.deactivated')
  if (error) throw new Error(`countDeactivationEvents(${id}): ${error.message}`)
  return data.length
}

/**
 * Auth-side ban state. `deactivateStudent` is a two-step flip — auth ban, then
 * the profile soft-delete — so the profile row alone does not prove the student
 * was actually locked out. Returns `banned_until` (null when not banned).
 */
async function readAuthBan(id: string): Promise<string | null> {
  const { data, error } = await admin.auth.admin.getUserById(id)
  if (error) throw new Error(`readAuthBan(${id}): ${error.message}`)
  const bannedUntil = (data.user as { banned_until?: string | null } | null)?.banned_until
  return bannedUntil ?? null
}

describe('toggleStudentStatus (app-layer integration)', () => {
  beforeAll(async () => {
    orgAId = await createTestOrg({ admin, name: `tss A ${suffix}`, slug: `tss-a-${suffix}` })
    orgBId = await createTestOrg({ admin, name: `tss B ${suffix}`, slug: `tss-b-${suffix}` })

    adminAId = await createTestUser({
      admin,
      orgId: orgAId,
      email: adminAEmail,
      password,
      role: 'admin',
    })
    adminBId = await createTestUser({
      admin,
      orgId: orgBId,
      email: adminBEmail,
      password,
      role: 'admin',
    })
    adminCId = await createTestUser({
      admin,
      orgId: orgAId,
      email: adminCEmail,
      password,
      role: 'admin',
    })
    studentId = await createTestUser({
      admin,
      orgId: orgAId,
      email: studentEmail,
      password,
      role: 'student',
    })
  })

  afterAll(async () => {
    const errors: string[] = []

    try {
      if (orgAId) {
        await cleanupTestData({
          admin,
          orgId: orgAId,
          userIds: [adminAId, adminCId, studentId, racedId].filter(
            (id): id is string => id !== undefined,
          ),
        })
      }
    } catch (e) {
      errors.push(`cleanupTestData(A): ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      if (orgBId) {
        await cleanupTestData({ admin, orgId: orgBId, userIds: adminBId ? [adminBId] : [] })
      }
    } catch (e) {
      errors.push(`cleanupTestData(B): ${e instanceof Error ? e.message : String(e)}`)
    }

    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  it('deactivates a student so they can no longer sign in', async () => {
    // Regression guard for the #815 bug class on `users`: if
    // applyStatusChange regressed to the RLS client, this write would be
    // rejected by the privilege revoke / row scope / trigger described in the
    // file header. The unit test mocks adminClient and would pass regardless —
    // only this tier can catch it.
    const before = await readUser(studentId)
    expect(before.deleted_at).toBeNull()
    oldSignIn = await getAuthenticatedClient({ email: studentEmail, password })
    expect((await readOwnRow(oldSignIn)).data).toEqual([{ id: studentId }])

    await signInAs(adminAEmail, password)
    const result = await toggleStudentStatus({ id: studentId, deactivate: true })

    expect(result.success).toBe(true)
    expect(await readOwnRow(oldSignIn)).toMatchObject(ENDED)

    const after = await readUser(studentId)
    expect(after.deleted_at).not.toBeNull()
    // The ban is the half that actually stops the student signing in; asserting
    // only deleted_at would let a regression that drops the ban pass while the
    // student keeps a working session.
    expect(await readAuthBan(studentId)).not.toBeNull()
    // …and prove the ban has the effect the title claims, rather than trusting
    // banned_until to mean gotrue will reject the credentials.
    await expect(signInAs(studentEmail, password)).rejects.toThrow('User is banned')
  })

  it('reactivates the student and restores their access when the same admin requests it', async () => {
    // Depends on the previous test DELIBERATELY: the deactivate→reactivate
    // round-trip is the behaviour under test. Vitest runs a file's tests in order;
    // the preconditions below fail loudly if that ever changes.
    const before = await readUser(studentId)
    expect(before.deleted_at).not.toBeNull()
    expect(await readAuthBan(studentId)).not.toBeNull()

    await signInAs(adminAEmail, password)
    const result = await toggleStudentStatus({ id: studentId, deactivate: false })

    expect(result.success).toBe(true)

    const after = await readUser(studentId)
    expect(after.deleted_at).toBeNull()
    expect(await readAuthBan(studentId)).toBeNull()
    // The round-trip is only complete if the student can actually authenticate
    // again — clearing banned_until is the mechanism, not the outcome.
    await expect(signInAs(studentEmail, password)).resolves.toBeUndefined()
    // The sign-in from before the deactivation stays ended.
    expect(await readOwnRow(oldSignIn)).toMatchObject(ENDED)
  })

  it('leaves the student untouched when an admin from another organisation tries to deactivate them', async () => {
    // Non-vacuous: assert the row is live before the blocked attempt, so "still not
    // deleted" afterwards proves real rejection, not an empty or already-deleted row
    // (code-style/testing.md R-TEST-03 — isolation negative assertions must be reachable).
    const before = await readUser(studentId)
    expect(before.deleted_at).toBeNull()

    await signInAs(adminBEmail, password)
    const result = await toggleStudentStatus({ id: studentId, deactivate: true })

    expect(result.success).toBe(false)
    if (result.success) throw new Error('expected cross-org deactivation to fail')
    expect(result.error).toBe('Student not found')

    const after = await readUser(studentId)
    expect(after.deleted_at).toBeNull()
    expect(await readAuthBan(studentId)).toBeNull()
  })

  it('keeps a person who is active already active when an admin reactivates them', async () => {
    expect((await readUser(studentId)).deleted_at).toBeNull()

    try {
      await signInAs(adminAEmail, password)
      expect(await toggleStudentStatus({ id: studentId, deactivate: false })).toEqual({
        success: true,
      })

      expect((await readUser(studentId)).deleted_at).toBeNull()
      expect(await readAuthBan(studentId)).toBeNull()
    } finally {
      // The next test starts with an active person, also when this one fails.
      const { data: rows, error: rowError } = await admin
        .from('users')
        .update({ deleted_at: null, deleted_by: null })
        .eq('id', studentId)
        .select('id')
      const { error: banError } = await admin.auth.admin.updateUserById(studentId, {
        ban_duration: 'none',
      })
      expect(rowError ?? banError).toBeNull()
      expect(rows).toHaveLength(1)
    }
  })

  it('keeps the ban after a failed deactivation and finishes it at the next press', async () => {
    expect((await readUser(studentId)).deleted_at).toBeNull()
    expect(await readAuthBan(studentId)).toBeNull()
    const eventsBefore = await countDeactivationEvents(studentId)
    await signInAs(adminAEmail, password)
    const firstAdmin = await requireAdmin()
    // A call that fails after the ban: the database call is faked, the ban and the row are real.
    const failingAdmin = {
      ...firstAdmin,
      supabase: {
        rpc: async () => ({ error: { message: 'connection lost' } }),
      } as unknown as typeof firstAdmin.supabase,
    }
    const failed = { success: false, error: NOT_FINISHED }

    expect(await deactivateStudent(studentId, failingAdmin)).toEqual(failed)
    expect(await readAuthBan(studentId)).not.toBeNull()
    expect((await readUser(studentId)).deleted_at).toBeNull()

    expect(await toggleStudentStatus({ id: studentId, deactivate: true })).toEqual({
      success: true,
    })
    const first = await readUser(studentId)
    expect(first).toMatchObject({ deleted_at: expect.any(String), deleted_by: adminAId })
    expect(await countDeactivationEvents(studentId)).toBe(eventsBefore + 1)

    // A second admin presses "Deactivate" in a dialog that was open before. The ban is lifted by
    // hand first, so that only this press can set it.
    const { error: unbanError } = await admin.auth.admin.updateUserById(studentId, {
      ban_duration: 'none',
    })
    expect(unbanError).toBeNull()
    await signInAs(adminCEmail, password)
    expect(await toggleStudentStatus({ id: studentId, deactivate: true })).toEqual({
      success: true,
    })

    expect(await readUser(studentId)).toEqual(first)
    expect(await countDeactivationEvents(studentId)).toBe(eventsBefore + 1)
    expect(await readAuthBan(studentId)).not.toBeNull()
    await expect(signInAs(studentEmail, password)).rejects.toThrow('User is banned')
  })

  it('keeps the first deactivation when two admins deactivate at once', async () => {
    const id = await createTestUser({
      admin,
      orgId: orgAId as string,
      email: racedEmail,
      password,
      role: 'student',
    })
    racedId = id
    await signInAs(adminCEmail, password)
    const slowAdmin = await requireAdmin()
    let first: Awaited<ReturnType<typeof readUser>> | undefined
    // The other admin's whole deactivation runs after this action read the person and ended the
    // sign-ins, and before it writes the row.
    const overtaken = {
      ...slowAdmin,
      supabase: {
        rpc: async (name: 'end_sign_ins', args: { p_user_id: string }) => {
          const answer = await slowAdmin.supabase.rpc(name, args)
          if (name !== 'end_sign_ins') return answer
          await signInAs(adminAEmail, password)
          expect(await toggleStudentStatus({ id, deactivate: true })).toEqual({ success: true })
          first = await readUser(id)
          await signInAs(adminCEmail, password)
          return answer
        },
      } as unknown as typeof slowAdmin.supabase,
    }

    const result = await deactivateStudent(id, overtaken)

    expect(first).toMatchObject({ deleted_at: expect.any(String), deleted_by: adminAId })
    expect(await readUser(id)).toEqual(first)
    expect(await countDeactivationEvents(id)).toBe(1)
    expect(result).toEqual({ success: false, error: NOT_FINISHED })
    expect(await readAuthBan(id)).not.toBeNull()

    expect(await toggleStudentStatus({ id, deactivate: true })).toEqual({ success: true })
    expect(await readUser(id)).toEqual(first)
    expect(await countDeactivationEvents(id)).toBe(1)
  })
})
