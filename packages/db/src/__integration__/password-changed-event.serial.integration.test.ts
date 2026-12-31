import type { SupabaseClient } from '@supabase/supabase-js'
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

/**
 * #2397 (R-LOG-01): each change of a password writes one `user.password_changed` event, also when no
 * app code runs after it. Serial: one test creates a trigger on the event log.
 */

const PASSWORD = 'test-pass-123'
const NEW_PASSWORD = 'brand-new-pass-456'

type Role = 'admin' | 'instructor' | 'student'
type Person = { id: string; email: string }

const suffix = `${fixtureSuffix()}-pc`
const admin = getAdminClient()
const userIds: string[] = []
const withoutRow: string[] = []
let orgId: string
let n = 0

async function person(role: Role): Promise<Person> {
  const email = `pc-${++n}-${suffix}@test.local`
  const id = await createTestUser({ admin, orgId, email, password: PASSWORD, role })
  userIds.push(id)
  return { id, email }
}

const signIn = ({ email }: Person) => getAuthenticatedClient({ email, password: PASSWORD })

/** A sign-in with the code of a recovery e-mail, with no password. */
async function signInByCode({ email }: Person): Promise<SupabaseClient> {
  const link = await admin.auth.admin.generateLink({ type: 'recovery', email })
  if (link.error) throw new Error(`generateLink: ${link.error.message}`)
  const client = getAnonClient()
  const { error } = await client.auth.verifyOtp({
    email,
    token: link.data.properties.email_otp,
    type: 'recovery',
  })
  if (error) throw new Error(`verifyOtp: ${error.message}`)
  return client
}

async function changeOwnPassword(client: SupabaseClient) {
  const { error } = await client.auth.updateUser({ password: NEW_PASSWORD })
  expect(error, 'password change').toBeNull()
}

/** A request to the sign-in service with no library and no app code. */
async function changeByDirectRequest(who: Person) {
  const { data } = await (await signIn(who)).auth.getSession()
  const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user`, {
    method: 'PUT',
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
      Authorization: `Bearer ${data.session?.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ password: NEW_PASSWORD }),
  })
  expect(response.status, 'password change').toBe(200)
}

/** Each event that names the person as actor or as resource. */
async function eventsOf(id: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select(
      'organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata',
    )
    .or(`actor_id.eq.${id},resource_id.eq.${id}`)
  if (error) throw new Error(`eventsOf: ${error.message}`)
  return data
}

const changeEvent = (id: string, role: Role) => ({
  organization_id: orgId,
  actor_id: id,
  actor_role: role,
  event_type: 'user.password_changed',
  resource_type: 'user',
  resource_id: id,
  metadata: {},
})

/** An update of the stored password as the database owner. */
function setStoredPassword(id: string, expression: string) {
  const { out, err } = psql(
    `UPDATE auth.users SET encrypted_password = ${expression} WHERE id = '${id}' RETURNING 'updated';`,
  )
  if (err) throw new Error(`setStoredPassword: ${err}`)
  expect(out, 'the row was updated').toContain('updated')
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `pc ${suffix}`, slug: `pc-${suffix}` })
})

afterAll(async () => {
  const errors: string[] = []
  for (const id of withoutRow) {
    const { error } = await admin.auth.admin.deleteUser(id)
    if (error) errors.push(`deleteUser: ${error.message}`)
  }
  await cleanupTestData({ admin, orgId, userIds })
  if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
})

describe('a change of a password', () => {
  it.each<[string, Role, (who: Person) => Promise<void>]>([
    [
      'by the person after a sign-in with a password',
      'student',
      async (who) => changeOwnPassword(await signIn(who)),
    ],
    [
      'by the person after a sign-in with a mailed code',
      'instructor',
      async (who) => changeOwnPassword(await signInByCode(who)),
    ],
    ['by a direct request to the sign-in service', 'admin', changeByDirectRequest],
    [
      'by an operator with the admin interface',
      'instructor',
      async (who) => {
        const { error } = await admin.auth.admin.updateUserById(who.id, { password: NEW_PASSWORD })
        expect(error, 'password change').toBeNull()
      },
    ],
  ])('writes one event for the person: %s', async (_case, role, change) => {
    const who = await person(role)
    expect(await eventsOf(who.id)).toEqual([])

    await change(who)

    expect(await eventsOf(who.id)).toEqual([changeEvent(who.id, role)])
  })

  it('writes one event for a deactivated person, and succeeds with none for a person with no user row', async () => {
    const email = `pc-norow-${suffix}@test.local`
    const created = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    })
    if (created.error) throw new Error(`createUser: ${created.error.message}`)
    const norow = { id: created.data.user.id, email }
    withoutRow.push(norow.id)

    await changeOwnPassword(await signIn(norow))

    await getAuthenticatedClient({ email, password: NEW_PASSWORD })
    expect(await eventsOf(norow.id)).toEqual([])

    const gone = await person('instructor')
    const { data, error } = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', gone.id)
      .select('id')
    expect(error).toBeNull()
    expect(data).toEqual([{ id: gone.id }])

    await changeOwnPassword(await signIn(gone))

    expect(await eventsOf(gone.id)).toEqual([changeEvent(gone.id, 'instructor')])
  })

  it('is the only step of a person that writes the event: a new user, a sign-in, a confirmed e-mail, the same stored password and an empty one write none', async () => {
    const who = await person('student')
    expect(await eventsOf(who.id)).toEqual([])
    const client = await signIn(who)
    const confirmed = await admin.auth.admin.updateUserById(who.id, { email_confirm: true })
    expect(confirmed.error).toBeNull()
    setStoredPassword(who.id, 'encrypted_password')
    expect(await eventsOf(who.id)).toEqual([])

    await changeOwnPassword(client)
    expect(await eventsOf(who.id)).toEqual([changeEvent(who.id, 'student')])

    setStoredPassword(who.id, `''`)
    expect(await eventsOf(who.id)).toEqual([changeEvent(who.id, 'student')])
  })

  it('fails when its event cannot be stored', async () => {
    const who = await person('student')
    // The trigger refuses only the events of this person, and the rollback removes it.
    const { err } = psql(`
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE FUNCTION public.zz_refuse_event() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $zz$ BEGIN RAISE EXCEPTION 'zz_event_refused'; END $zz$;
CREATE TRIGGER zz_refuse_event BEFORE INSERT ON public.audit_events
FOR EACH ROW WHEN (NEW.actor_id = '${who.id}') EXECUTE FUNCTION public.zz_refuse_event();
UPDATE auth.users SET encrypted_password = 'zz-changed' WHERE id = '${who.id}';
ROLLBACK;`)

    expect(err).toContain('zz_event_refused')
  })
})
