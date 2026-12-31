import { randomUUID } from 'node:crypto'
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
const userIds: string[] = []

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
  for (const [who, role] of [
    ['one', 'admin'],
    ['two', 'student'],
    ['three', 'student'],
  ] as const) {
    userIds.push(
      await createTestUser({ admin, orgId, email: email(who), password: PASSWORD, role }),
    )
  }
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
    const replace = { ...png, upsert: true }
    const names = async () =>
      (await admin.storage.from(BUCKET).list(orgId)).data?.map((f) => f.name)

    expect((await stale.upload(`${orgId}/kept.png`, PNG, png)).error).toBeNull()
    expect((await stale.upload(`${orgId}/kept.png`, PNG, replace)).error).toBeNull()
    expect((await stale.list(orgId)).data?.map((f) => f.name)).toEqual(['kept.png'])
    await signOut(session)

    expect((await stale.upload(`${orgId}/late.png`, PNG, png)).error).not.toBeNull()
    expect((await stale.list(orgId)).data ?? []).toEqual([])
    expect((await stale.upload(`${orgId}/kept.png`, PNG, replace)).error).not.toBeNull()
    expect((await stale.remove([`${orgId}/kept.png`])).data ?? []).toEqual([])
    expect(await names()).toEqual(['kept.png'])
  })
})

const readRow = (client: SupabaseClient, userId: string) =>
  client.from('users').select('id').eq('id', userId)

/** A person of one test only. */
async function newPerson(who: string, role: 'admin' | 'student') {
  const userId = await createTestUser({
    admin,
    orgId,
    email: email(who),
    password: PASSWORD,
    role,
  })
  userIds.push(userId)
  return userId
}

/** The row change alone, with no app around it. */
async function setDeletedAt(userId: string, deletedAt: string | null) {
  const { data, error } = await admin
    .from('users')
    .update({ deleted_at: deletedAt })
    .eq('id', userId)
    .select('id')
  if (error || data.length !== 1) throw new Error(`deleted_at: ${error?.message ?? 'no row'}`)
}

async function ban(userId: string) {
  const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: '876600h' })
  if (error) throw new Error(`ban: ${error.message}`)
}

async function bannedUntil(userId: string): Promise<string | null> {
  const { data, error } = await admin.auth.admin.getUserById(userId)
  if (error) throw new Error(`banned until: ${error.message}`)
  return (data.user as { banned_until?: string | null }).banned_until ?? null
}

function sessionCount(userId: string): string {
  const { out, err } = psql(`SELECT count(*) FROM auth.sessions WHERE user_id = '${userId}';`)
  if (err) throw new Error(`sessions: ${err}`)
  return out
}

describe('a change of the deactivation of a person', () => {
  it('ends each sign-in of that person and refuses each new one until the reactivation', async () => {
    const userId = await newPerson('gone', 'admin')
    const first = await signIn('gone')
    const second = await signIn('gone')
    const bystander = await signIn('three')
    const bucket = first.client.storage.from(BUCKET)
    const png = { contentType: 'image/png' }
    expect((await bucket.upload(`${orgId}/gone.png`, PNG, png)).error).toBeNull()
    expect((await readRow(withToken(first.token), userId)).data).toEqual([{ id: userId }])
    expect(sessionCount(userId)).toBe('2')

    await setDeletedAt(userId, new Date().toISOString())

    expect(sessionCount(userId)).toBe('0')
    expect(await readRow(withToken(first.token), userId)).toMatchObject(ENDED)
    expect(await readRow(withToken(second.token), userId)).toMatchObject(ENDED)
    expect((await readRow(bystander.client, bystander.userId)).data).toEqual([
      { id: bystander.userId },
    ])

    // The right password still gives a session, which opens nothing.
    const during = await signIn('gone')
    expect(await readRow(during.client, userId)).toMatchObject(ENDED)
    expect(await during.client.rpc('is_admin')).toMatchObject(ENDED)
    const stale = during.client.storage.from(BUCKET)
    expect((await stale.upload(`${orgId}/late.png`, PNG, png)).error).not.toBeNull()
    expect((await stale.list(orgId)).data ?? []).toEqual([])

    // An app version before this one also banned the person.
    await ban(userId)
    expect(await bannedUntil(userId)).not.toBeNull()
    await setDeletedAt(userId, null)

    expect(await bannedUntil(userId)).toBeNull()
    expect(await readRow(withToken(first.token), userId)).toMatchObject(ENDED)
    expect(await readRow(withToken(during.token), userId)).toMatchObject(ENDED)
    const after = await signIn('gone')
    expect((await readRow(after.client, userId)).data).toEqual([{ id: userId }])
  })

  it('does not happen on another write, which ends no sign-in and lifts no ban', async () => {
    const userId = await newPerson('kept', 'student')
    const signedIn = await signIn('kept')
    await ban(userId)

    await setDeletedAt(userId, null)
    const { error } = await admin.from('users').update({ full_name: 'Kept' }).eq('id', userId)
    expect(error).toBeNull()

    expect((await readRow(signedIn.client, userId)).data).toEqual([{ id: userId }])
    expect(await bannedUntil(userId)).not.toBeNull()
  })
})

/** The request check as the Data API runs it: the claims of the token and the role of the caller. */
function checkRequest(claims: Record<string, unknown>, setup = '') {
  return psql(`
BEGIN;
SET LOCAL lock_timeout = '5s';
${setup}
SELECT set_config('request.jwt.claims', '${JSON.stringify({ role: 'authenticated', ...claims })}', true);
SET LOCAL ROLE authenticated;
SELECT api_guard.check_request();
ROLLBACK;`).err
}

const BY_PASSWORD = [{ method: 'password' }]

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
    const claims = { sub: own.userId, session_id: own.sessionId, amr: BY_PASSWORD }

    expect(checkRequest(claims)).toBe('')
    expect(checkRequest(claims, endsAt(own.sessionId, '1 hour'))).toBe('')
    // A second factor adds a method, and the password stays in the list.
    expect(checkRequest({ ...claims, amr: [{ method: 'totp' }, ...BY_PASSWORD] })).toBe('')
  })

  it.each([
    ['no session', () => ({})],
    ['the session of another person', () => ({ session_id: foreign.sessionId })],
    ['a session that is not an id', () => ({ session_id: 'not-an-id' })],
    ['no sign-in method', () => ({ session_id: own.sessionId, amr: undefined })],
  ])('is refused with %s', (_case, claims) => {
    const sent = { sub: own.userId, amr: BY_PASSWORD, ...claims() }

    expect(checkRequest(sent)).toContain('"sign_in_ended"')
  })

  it('is refused when its person has a live session and no users row', () => {
    const userId = randomUUID()
    const sessionId = randomUUID()
    const bare = `INSERT INTO auth.users (id, email) VALUES ('${userId}', '${userId}@guard.invalid');
INSERT INTO auth.sessions (id, user_id) VALUES ('${sessionId}', '${userId}');`

    const claims = { sub: userId, session_id: sessionId, amr: BY_PASSWORD }

    expect(checkRequest(claims, bare)).toContain('"sign_in_ended"')
  })

  it('is refused when the end of its session has passed', () => {
    const claims = { sub: own.userId, session_id: own.sessionId, amr: BY_PASSWORD }

    expect(checkRequest(claims, endsAt(own.sessionId, '-1 minute'))).toContain('"sign_in_ended"')
  })
})
