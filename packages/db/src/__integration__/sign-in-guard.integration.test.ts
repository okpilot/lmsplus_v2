import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

/** #2397: the database refuses an ended sign-in at the next request. */

const PASSWORD = 'test-pass-123'
const BUCKET = 'question-images'
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const ENDED = { status: 401, error: { code: 'sign_in_ended', message: 'not_authenticated' } }

const suffix = fixtureSuffix()
const admin = getAdminClient()
const email = (who: string) => `guard-${who}-${suffix}@test.local`

let orgId: string
let otherOrgId: string
const userIds: string[] = []
const otherUserIds: string[] = []

type SignIn = { client: SupabaseClient; token: string; sessionId: string; userId: string }

/** One more sign-in of a person: each call makes its own session. */
async function signIn(who: string): Promise<SignIn> {
  const client = await getAuthenticatedClient({ email: email(who), password: PASSWORD })
  const { data, error } = await client.auth.getSession()
  if (error || !data.session) throw new Error(`session: ${error?.message ?? 'none'}`)
  const token = data.session.access_token
  const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString())
  return { client, token, sessionId: claims.session_id, userId: data.session.user.id }
}

/** A client that keeps the access token after the sign-out, as a copy of the token does. */
function withToken(token: string): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    { accessToken: async () => token },
  )
}

async function signOut({ client }: SignIn) {
  const { error } = await client.auth.signOut({ scope: 'local' })
  if (error) throw new Error(`sign out: ${error.message}`)
}

async function fullName(userId: string): Promise<string> {
  const { data, error } = await admin.from('users').select('full_name').eq('id', userId).single()
  if (error) throw new Error(`full name: ${error.message}`)
  return data.full_name as string
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `guard ${suffix}`, slug: `guard-${suffix}` })
  otherOrgId = await createTestOrg({
    admin,
    name: `guard other ${suffix}`,
    slug: `guard-other-${suffix}`,
  })
  for (const [who, role] of [
    ['one', 'admin'],
    ['two', 'student'],
    ['three', 'student'],
    ['four', 'instructor'],
  ] as const) {
    userIds.push(
      await createTestUser({ admin, orgId, email: email(who), password: PASSWORD, role }),
    )
  }
  otherUserIds.push(
    await createTestUser({
      admin,
      orgId: otherOrgId,
      email: email('far'),
      password: PASSWORD,
      role: 'admin',
    }),
  )
})

afterAll(async () => {
  const errors: string[] = []

  try {
    if (orgId) {
      const { data, error } = await admin.storage.from(BUCKET).list(orgId)
      if (error) console.error('[sign-in-guard] list for cleanup failed:', error.message)
      const paths = (data ?? []).map((file) => `${orgId}/${file.name}`)
      if (paths.length > 0) {
        const { error: removeError } = await admin.storage.from(BUCKET).remove(paths)
        if (removeError) console.error('[sign-in-guard] remove failed:', removeError.message)
      }
      await cleanupTestData({ admin, orgId, userIds })
    }
  } catch (e) {
    errors.push(`cleanup: ${e instanceof Error ? e.message : String(e)}`)
  }
  try {
    if (otherOrgId) await cleanupTestData({ admin, orgId: otherOrgId, userIds: otherUserIds })
  } catch (e) {
    errors.push(`cleanup (other): ${e instanceof Error ? e.message : String(e)}`)
  }

  if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
})

describe('the token of a signed-out session', () => {
  it('is refused for a read, a function and a write, while other callers keep their access', async () => {
    const ended = await signIn('one')
    const other = await signIn('one')
    const stale = withToken(ended.token)
    const readOwnRow = (client: SupabaseClient) =>
      client.from('users').select('id').eq('id', ended.userId)

    expect((await readOwnRow(stale)).data).toEqual([{ id: ended.userId }])
    await signOut(ended)

    expect(await readOwnRow(stale)).toMatchObject(ENDED)
    expect(await stale.rpc('is_admin')).toMatchObject(ENDED)
    const before = await fullName(ended.userId)
    const write = await stale
      .from('users')
      .update({ full_name: 'Written after sign-out' })
      .eq('id', ended.userId)
      .select('id')
    expect(write).toMatchObject(ENDED)
    expect(await fullName(ended.userId)).toBe(before)

    expect((await readOwnRow(other.client)).data).toEqual([{ id: ended.userId }])
    expect((await readOwnRow(admin)).data).toEqual([{ id: ended.userId }])
    // The refusal is the one of the table: the request check itself lets `anon` pass.
    expect((await readOwnRow(getAnonClient())).error?.message).toContain('table users')
  })

  it('cannot upload, list, replace or remove a question image', async () => {
    const session = await signIn('one')
    const stale = withToken(session.token).storage.from(BUCKET)
    const png = { contentType: 'image/png' }
    const names = async () =>
      (await admin.storage.from(BUCKET).list(orgId)).data?.map((f) => f.name)

    expect((await stale.upload(`${orgId}/kept.png`, PNG, png)).error).toBeNull()
    expect((await stale.update(`${orgId}/kept.png`, PNG, png)).error).toBeNull()
    expect((await stale.list(orgId)).data?.map((f) => f.name)).toEqual(['kept.png'])
    await signOut(session)

    expect((await stale.upload(`${orgId}/late.png`, PNG, png)).error).not.toBeNull()
    expect((await stale.list(orgId)).data ?? []).toEqual([])
    expect((await stale.update(`${orgId}/kept.png`, PNG, png)).error).not.toBeNull()
    expect((await stale.remove([`${orgId}/kept.png`])).data ?? []).toEqual([])
    expect(await names()).toEqual(['kept.png'])
  })
})

const endSignIns = (caller: SupabaseClient, userId: string) =>
  caller.rpc('end_sign_ins', { p_user_id: userId })

const readRow = (client: SupabaseClient, userId: string) =>
  client.from('users').select('id').eq('id', userId)

async function endedEvents(targetId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id, resource_id, metadata')
    .eq('event_type', 'user.sign_ins_ended')
    .eq('resource_id', targetId)
  if (error) throw new Error(`events: ${error.message}`)
  return data
}

describe('ending the sign-ins of a person', () => {
  it('lets an admin end each sign-in of that person only, who can then sign in again', async () => {
    const boss = await signIn('one')
    const first = await signIn('two')
    const second = await signIn('two')
    const bystander = await signIn('three')
    expect((await readRow(withToken(first.token), first.userId)).data).toEqual([
      { id: first.userId },
    ])

    expect((await endSignIns(boss.client, first.userId)).error).toBeNull()

    const events = await endedEvents(first.userId)
    expect(events).toMatchObject([{ actor_id: boss.userId, resource_id: first.userId }])
    // The number of ended sign-ins, and no other data.
    expect(events.map((e) => Object.values(e.metadata ?? {}))).toEqual([[2]])
    // Nothing is left to end: the call succeeds and records no second event.
    expect((await endSignIns(boss.client, first.userId)).error).toBeNull()
    expect(await endedEvents(first.userId)).toHaveLength(1)

    expect(await readRow(withToken(first.token), first.userId)).toMatchObject(ENDED)
    expect(await readRow(withToken(second.token), second.userId)).toMatchObject(ENDED)
    expect((await readRow(bystander.client, bystander.userId)).data).toEqual([
      { id: bystander.userId },
    ])
    expect((await readRow(boss.client, boss.userId)).data).toEqual([{ id: boss.userId }])
    const after = await signIn('two')
    expect((await readRow(after.client, after.userId)).data).toEqual([{ id: after.userId }])
  })

  it.each([
    ['a student', 'two', 'P0001'],
    ['an instructor', 'four', 'P0001'],
    ['an admin of another organisation', 'far', 'P0001'],
    // No sign-in: `anon` has no EXECUTE.
    ['a caller with no sign-in', null, '42501'],
  ])('is refused to %s', async (_case, who, code) => {
    const target = await signIn('three')
    const caller = who === null ? getAnonClient() : (await signIn(who)).client
    expect((await readRow(target.client, target.userId)).data).toEqual([{ id: target.userId }])

    expect((await endSignIns(caller, target.userId)).error?.code).toBe(code)

    expect(await endedEvents(target.userId)).toEqual([])

    expect((await readRow(target.client, target.userId)).data).toEqual([{ id: target.userId }])
  })
})

/** The request check as the Data API runs it: the claims of the token and the role of the caller. */
function checkRequest(claims: Record<string, string>, setup = '') {
  return psql(`
BEGIN;
SET LOCAL lock_timeout = '5s';
${setup}
SELECT set_config('request.jwt.claims', '${JSON.stringify({ role: 'authenticated', ...claims })}', true);
SET LOCAL ROLE authenticated;
SELECT api_guard.check_request();
ROLLBACK;`).err
}

const endsAt = (sessionId: string, offset: string) =>
  `UPDATE auth.sessions SET not_after = now() + interval '${offset}' WHERE id = '${sessionId}';`

describe('a token that names no live session of its person', () => {
  let own: SignIn
  let foreign: SignIn

  beforeAll(async () => {
    own = await signIn('one')
    foreign = await signIn('two')
  })

  it('passes when it names a live session of its person, also one with a later end', () => {
    const claims = { sub: own.userId, session_id: own.sessionId }

    expect(checkRequest(claims)).toBe('')
    expect(checkRequest(claims, endsAt(own.sessionId, '1 hour'))).toBe('')
  })

  it.each([
    ['no session', () => ({})],
    ['the session of another person', () => ({ session_id: foreign.sessionId })],
    ['a session that is not an id', () => ({ session_id: 'not-an-id' })],
  ])('is refused with %s', (_case, claims) => {
    expect(checkRequest({ sub: own.userId, ...claims() })).toContain('"sign_in_ended"')
  })

  it('is refused when the end of its session has passed', () => {
    const claims = { sub: own.userId, session_id: own.sessionId }

    expect(checkRequest(claims, endsAt(own.sessionId, '-1 minute'))).toContain('"sign_in_ended"')
  })
})
