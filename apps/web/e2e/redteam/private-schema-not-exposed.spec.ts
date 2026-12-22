/**
 * Red Team Spec — Vector SK (#2251): a signed-in student calls the definer functions of schema
 * `private` directly through the API.
 *
 * `authenticated` has USAGE on `private` and EXECUTE on `private.live_exam_mode()` and
 * `private.accessible_subject_ids()`. R-FN-02 and R-FN-03 rely on one more guard: the API does not
 * expose `private`. This spec pins that guard for PostgREST and for GraphQL.
 * `authenticated` can also run `private.is_active_user()`, which has caller rights. PGRST106 refuses
 * the whole schema, so the result does not depend on the function.
 *
 * Expected: PostgREST answers PGRST106 for schema `private`, for a signed-in caller and for anon.
 * GraphQL has no field for `private.live_exam_mode()`. GraphQL shows no function that returns a set
 * of uuid, so the PostgREST tests cover `private.accessible_subject_ids()`.
 * CONTROL: the same client and call shape reach `is_admin` in the exposed schema `public`.
 *
 * Scope: the local stack. The spec does not read the API settings of the hosted project.
 * Hermetic: the spec writes no rows. It uses the shared attacker user only.
 */

import { expect, test } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { ATTACKER_EMAIL, ATTACKER_PASSWORD, seedRedTeamUsers } from './helpers/seed-users'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!ANON_KEY) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')

const PRIVATE_FUNCTIONS = ['live_exam_mode', 'accessible_subject_ids']
const PRIVATE_GRAPHQL_FIELDS = ['live_exam_mode', 'liveExamMode']

const anonClient = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function graphqlFieldNames(client: SupabaseClient): Promise<string[]> {
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  expect(token, 'signed-in session token').toBeTruthy()
  const res = await fetch(`${SUPABASE_URL}/graphql/v1`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY as string,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query: '{ __schema { queryType { fields { name } } mutationType { fields { name } } } }',
    }),
  })
  expect(res.status).toBe(200)
  const body = (await res.json()) as {
    data: {
      __schema: {
        queryType: { fields: { name: string }[] }
        mutationType: { fields: { name: string }[] } | null
      }
    }
  }
  const schema = body.data.__schema
  return [...schema.queryType.fields, ...(schema.mutationType?.fields ?? [])].map((f) => f.name)
}

test.describe('Red Team: the API does not expose the private schema', () => {
  let student: SupabaseClient

  test.beforeAll(async () => {
    await seedRedTeamUsers()
    student = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
  })

  test('control: a signed-in student reaches is_admin in the public schema and gets false', async () => {
    const { data, error } = await student.schema('public').rpc('is_admin')
    expect(error).toBeNull()
    expect(data).toBe(false)
  })

  for (const fn of PRIVATE_FUNCTIONS) {
    test(`a signed-in student cannot call private.${fn} through PostgREST`, async () => {
      const { data, error } = await student.schema('private').rpc(fn)
      expect(data).toBeNull()
      expect(error?.code).toBe('PGRST106')
    })

    test(`an anonymous caller cannot call private.${fn} through PostgREST`, async () => {
      const { data, error } = await anonClient.schema('private').rpc(fn)
      expect(data).toBeNull()
      expect(error?.code).toBe('PGRST106')
    })
  }

  test('a schema-qualified name in the rpc path does not reach private.live_exam_mode', async () => {
    const { data } = await student.auth.getSession()
    const token = data.session?.access_token
    expect(token, 'signed-in session token').toBeTruthy()
    const call = (name: string) =>
      fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: {
          apikey: ANON_KEY as string,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      })
    const control = await call('is_admin')
    expect(control.status).toBe(200)
    expect(await control.json()).toBe(false)
    for (const name of ['private.live_exam_mode', '%22private%22.live_exam_mode']) {
      const res = await call(name)
      expect(res.status).toBe(404)
      expect(((await res.json()) as { code: string }).code).toBe('PGRST202')
    }
  })

  test('GraphQL shows public functions to a signed-in student and not private.live_exam_mode', async () => {
    const names = await graphqlFieldNames(student)
    expect(names).toContain('is_admin')
    expect(names.filter((n) => PRIVATE_GRAPHQL_FIELDS.includes(n))).toEqual([])
  })
})
