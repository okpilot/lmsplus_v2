// App-layer integration tier (#925) — toggleStudentStatus against real Postgres.
//
// toggle-student-status.ts writes through the service-role adminClient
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
// the action regressed to the RLS client, while every real deactivation
// silently failed in production.
import { adminClient } from '@repo/db/admin'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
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
/** A second admin of the students' organisation. */
let adminCId: string | undefined
const studentIds: string[] = []

const adminAEmail = `int-tss-admin-a-${suffix}@test.local`
const adminBEmail = `int-tss-admin-b-${suffix}@test.local`
const adminCEmail = `int-tss-admin-c-${suffix}@test.local`

const ENDED = { status: 401, error: { code: 'sign_in_ended', message: 'not_authenticated' } }

type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>

/** Each test has its own student. */
async function newStudent(who: string) {
  const email = `int-tss-${who}-${suffix}@test.local`
  const id = await createTestUser({
    admin,
    orgId: orgAId as string,
    email,
    password,
    role: 'student',
  })
  studentIds.push(id)
  return { id, email }
}

/** A sign-in of its own, apart from the cookie jar of the admin. */
const signInStudent = (email: string) => getAuthenticatedClient({ email, password })

/** The password step of a student. */
async function signInAccepted(email: string) {
  const pending = signInStudent(email)
  await expect(pending).resolves.toBeDefined()
  return pending
}

const readOwnRow = (client: Client, id: string) => client.from('users').select('id').eq('id', id)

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

/** `banned_until` of the auth server (null when not banned). */
async function readAuthBan(id: string): Promise<string | null> {
  const { data, error } = await admin.auth.admin.getUserById(id)
  if (error) throw new Error(`readAuthBan(${id}): ${error.message}`)
  const bannedUntil = (data.user as { banned_until?: string | null } | null)?.banned_until
  return bannedUntil ?? null
}

/** A ban as an app version before this one, or an operator, sets it. */
async function ban(id: string) {
  const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: '876600h' })
  if (error) throw new Error(`ban(${id}): ${error.message}`)
  expect(await readAuthBan(id)).not.toBeNull()
}

/** What the auth server says to a password attempt. */
async function authAnswer(email: string) {
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    { auth: { persistSession: false } },
  )
  const { error } = await client.auth.signInWithPassword({ email, password: 'not the password' })
  return { status: error?.status, code: error?.code, message: error?.message }
}

async function press(adminEmail: string, id: string, deactivate: boolean) {
  await signInAs(adminEmail, password)
  return toggleStudentStatus({ id, deactivate })
}

/** The state of a person before a test. */
const START = {
  active: async (_id: string) => {},
  deactivated: async (id: string) => {
    expect(await press(adminAEmail, id, true)).toEqual({ success: true })
  },
}

/** Runs `other` once, after the next press has read the person and before it writes the row. */
function beforeTheNextRowWrite(other: () => Promise<void>) {
  const realFrom = adminClient.from.bind(adminClient)
  const state = { ran: false }
  const spy = vi.spyOn(adminClient, 'from').mockImplementation(((table: 'users') => {
    const builder = realFrom(table)
    const realUpdate = builder.update.bind(builder)
    builder.update = ((...args: Parameters<typeof realUpdate>) => {
      const query = realUpdate(...args)
      const realThen = query.then.bind(query)
      vi.spyOn(query, 'then').mockImplementation((onValue, onError) => {
        const first = state.ran ? Promise.resolve() : other()
        state.ran = true
        return first.then(() => realThen()).then(onValue, onError)
      })
      return query
    }) as typeof builder.update
    return builder
  }) as typeof adminClient.from)
  return { state, restore: () => spy.mockRestore() }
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
  })

  afterAll(async () => {
    const errors: string[] = []

    try {
      if (orgAId) {
        await cleanupTestData({
          admin,
          orgId: orgAId,
          userIds: [adminAId, adminCId, ...studentIds].filter(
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

  it('refuses each request of a deactivated student, from an old sign-in and from a new one', async () => {
    // Also the #815 bug class on `users`: a write through the RLS client would be
    // rejected by the privilege revoke, the row scope or the trigger of the file header.
    const { id, email } = await newStudent('deactivated')
    const before = await signInStudent(email)
    expect((await readOwnRow(before, id)).data).toEqual([{ id }])

    expect(await press(adminAEmail, id, true)).toEqual({ success: true })

    expect(await readUser(id)).toMatchObject({
      deleted_at: expect.any(String),
      deleted_by: adminAId,
    })
    expect(await countDeactivationEvents(id)).toBe(1)
    expect(await readOwnRow(before, id)).toMatchObject(ENDED)
    // The password step still works; the first request is refused.
    const after = await signInAccepted(email)
    expect(await readOwnRow(after, id)).toMatchObject(ENDED)
    expect(await readAuthBan(id)).toBeNull()
  })

  it('gives a wrong password of a deactivated account the answer of an unknown account', async () => {
    const { id, email } = await newStudent('same-answer')
    expect(await press(adminAEmail, id, true)).toEqual({ success: true })

    const unknown = await authAnswer(`int-tss-nobody-${suffix}@test.local`)

    expect(unknown.message).toBe('Invalid login credentials')
    expect(await authAnswer(email)).toEqual(unknown)
  })

  it('lets a reactivated student sign in again and keeps each earlier sign-in ended', async () => {
    const { id, email } = await newStudent('reactivated')
    const before = await signInStudent(email)
    expect(await press(adminAEmail, id, true)).toEqual({ success: true })
    const during = await signInAccepted(email)
    // An app version before this one also banned the person.
    await ban(id)

    expect(await press(adminAEmail, id, false)).toEqual({ success: true })

    expect(await readUser(id)).toMatchObject({ deleted_at: null, deleted_by: null })
    expect(await readAuthBan(id)).toBeNull()
    expect(await readOwnRow(before, id)).toMatchObject(ENDED)
    expect(await readOwnRow(during, id)).toMatchObject(ENDED)
    const after = await signInStudent(email)
    expect((await readOwnRow(after, id)).data).toEqual([{ id }])
  })

  it('changes nothing for an active student who is reactivated, not the sign-in and not a ban', async () => {
    const { id, email } = await newStudent('active')
    const signedIn = await signInStudent(email)
    // An operator's ban stays.
    await ban(id)

    expect(await press(adminAEmail, id, false)).toEqual({ success: true })

    expect((await readOwnRow(signedIn, id)).data).toEqual([{ id }])
    expect(await readUser(id)).toMatchObject({ deleted_at: null })
    expect(await readAuthBan(id)).not.toBeNull()
  })

  it('keeps the first time and admin when a second admin deactivates again', async () => {
    const { id } = await newStudent('twice')
    expect(await press(adminAEmail, id, true)).toEqual({ success: true })
    const first = await readUser(id)

    expect(await press(adminCEmail, id, true)).toEqual({ success: true })

    expect(first).toMatchObject({ deleted_at: expect.any(String), deleted_by: adminAId })
    expect(await readUser(id)).toEqual(first)
    expect(await countDeactivationEvents(id)).toBe(1)
    expect(await readAuthBan(id)).toBeNull()
  })

  // The second admin's whole press runs between the read and the write of the first one.
  it.each([
    ['two deactivations', 'both-off', 'active', true, true, 'second', 1],
    ['a reactivation during a deactivation', 'off-on', 'active', true, false, 'first', 1],
    ['two reactivations', 'both-on', 'deactivated', false, false, 'nobody', 1],
  ] as const)('ends with a row and sign-ins that match after %s', async (...row) => {
    const [, who, start, firstPress, secondPress, deactivatedBy, events] = row
    const { id, email } = await newStudent(who)
    await START[start](id)
    await signInAs(adminCEmail, password)
    const race = beforeTheNextRowWrite(async () => {
      expect(await press(adminAEmail, id, secondPress)).toEqual({ success: true })
      await signInAs(adminCEmail, password)
    })

    try {
      expect(await toggleStudentStatus({ id, deactivate: firstPress })).toEqual({ success: true })
    } finally {
      race.restore()
    }

    expect(race.state.ran).toBe(true)
    const by = { first: adminCId, second: adminAId, nobody: null }[deactivatedBy]
    expect((await readUser(id)).deleted_by).toBe(by)
    expect(await countDeactivationEvents(id)).toBe(events)
    const answer = await readOwnRow(await signInStudent(email), id)
    const seen = { code: answer.error?.code ?? null, rows: answer.data?.length ?? 0 }
    expect(seen).toEqual(by === null ? { code: null, rows: 1 } : { code: 'sign_in_ended', rows: 0 })
  })

  it('leaves the student untouched when an admin from another organisation tries to deactivate them', async () => {
    // Non-vacuous: assert the row is live before the blocked attempt, so "still not
    // deleted" afterwards proves real rejection (R-TEST-03).
    const { id } = await newStudent('other-org')
    expect((await readUser(id)).deleted_at).toBeNull()

    expect(await press(adminBEmail, id, true)).toEqual({
      success: false,
      error: 'Student not found',
    })

    expect((await readUser(id)).deleted_at).toBeNull()
  })
})
