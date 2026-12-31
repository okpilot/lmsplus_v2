/**
 * Red Team Spec: the live token of a sign-in by a mailed code (#2397) — Vectors VA, VB
 *
 * VA: the token goes directly to the Data API: GET, HEAD with a count, a function, the OpenAPI root,
 *     a GraphQL query and GraphQL introspection. Expected: 401 and no data, also after a renewal.
 *     CONTROL: the same requests with a password sign-in of the same student answer 200 with the data.
 * VB: a code sign-in older than 10 minutes is renewed, and its token is changed to look recent.
 *     Expected: `resetOwnPassword` and the reset page refuse it, the password stays the same, and the
 *     sign-in leaves this device.
 *     CONTROL: the same request with the same sign-in, when it is recent, changes the password.
 *
 * Status: Expected to PASS.
 */

import { type APIRequestContext, type BrowserContext, expect, test } from '@playwright/test'
import { createClient, type Session } from '@supabase/supabase-js'
import { psql } from '../../../../packages/db/src/__integration__/psql'
import {
  cleanupLinkStudents,
  createLinkStudent,
  issueSetPasswordLink,
} from '../helpers/set-password-link'
import { getAdminClient } from '../helpers/supabase'
import { chunkValue, encodeSession, readAuthSession } from './helpers/force-token-refresh'
import { buildReplayHeaders, watchServerActions } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const RESET_URL = `${BASE_URL}/auth/reset-password`
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!ANON_KEY) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')

const OLD_PASSWORD = 'rt-code-token-old-2026!'
const NEW_PASSWORD = 'rt-code-token-new-2026!'
const COOKIE_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`
const ACTION_HEADERS = { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8' }

type Student = { id: string; email: string }

function authClient() {
  return createClient(SUPABASE_URL, ANON_KEY as string, {
    auth: { autoRefreshToken: false, persistSession: false },
  }).auth
}

async function seedStudent(slot: string): Promise<Student> {
  const { userId, email } = await createLinkStudent({ slot })
  const { error } = await getAdminClient().auth.admin.updateUserById(userId, {
    password: OLD_PASSWORD,
  })
  if (error) throw new Error(`seedStudent: ${error.message}`)
  return { id: userId, email }
}

async function codeSession(email: string): Promise<Session> {
  const { tokenHash } = await issueSetPasswordLink(email)
  const { data, error } = await authClient().verifyOtp({ token_hash: tokenHash, type: 'recovery' })
  if (error || !data.session) throw new Error(`codeSession: ${error?.message}`)
  return data.session
}

async function renew(session: Session): Promise<Session> {
  const { data, error } = await authClient().refreshSession({
    refresh_token: session.refresh_token,
  })
  if (error || !data.session) throw new Error(`renew: ${error?.message}`)
  return data.session
}

function readClaims(session: Session): {
  session_id: string
  amr: { method: string; timestamp: number }[]
} {
  const payload = session.access_token.split('.')[1] ?? ''
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'))
}

/** Moves the time of the sign-in back, as if the person had waited. */
function makeOld(session: Session, minutes: number): void {
  const { out, err } = psql(`
    WITH moved AS (
      UPDATE auth.mfa_amr_claims
      SET created_at = created_at - interval '${minutes} minutes',
          updated_at = updated_at - interval '${minutes} minutes'
      WHERE session_id = '${readClaims(session).session_id}'
      RETURNING 1
    ) SELECT count(*) FROM moved;`)
  if (err || out !== '1') throw new Error(`makeOld: ${err || `${out} rows`}`)
}

/** The same token with the time of the sign-in set to now; the signature is now wrong. */
function withRecentTime(session: Session): Session {
  const [header, , signature] = session.access_token.split('.')
  const claims = {
    ...readClaims(session),
    amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }],
  }
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  return { ...session, access_token: `${header}.${payload}.${signature}` }
}

async function signInErrorCode(email: string, password: string): Promise<string | null> {
  const { error } = await authClient().signInWithPassword({ email, password })
  return error ? (error.code ?? 'unknown') : null
}

test.describe('Red Team: live token of a sign-in by a mailed code (VA, VB)', () => {
  test.setTimeout(150_000)
  test.use({ storageState: { cookies: [], origins: [] } })

  const contexts: BrowserContext[] = []

  test.beforeAll(() => {
    expect(SUPABASE_URL).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):54321/)
  })

  test.afterEach(async () => {
    for (const context of contexts.splice(0)) await context.close()
    await cleanupLinkStudents()
  })

  test('VA: no Data API transport answers a sign-in by a mailed code', async ({ request }) => {
    const student = await seedStudent('rt-va-data-api')
    const ownRow = `${SUPABASE_URL}/rest/v1/users?select=id&id=eq.${student.id}`
    type Headers = Record<string, string>
    const graphql = (query: string) => (api: APIRequestContext, headers: Headers) =>
      api.post(`${SUPABASE_URL}/graphql/v1`, { headers, data: { query } })
    // [transport, request, text that a password sign-in gets in the body or the count header]
    const transports = [
      [
        'GET',
        (api: APIRequestContext, headers: Headers) => api.get(ownRow, { headers }),
        student.id,
      ],
      [
        'HEAD with a count',
        (api: APIRequestContext, headers: Headers) =>
          api.head(ownRow, { headers: { ...headers, prefer: 'count=exact' } }),
        '0-0/1',
      ],
      [
        'function',
        (api: APIRequestContext, headers: Headers) =>
          api.post(`${SUPABASE_URL}/rest/v1/rpc/is_admin`, { headers, data: {} }),
        'false',
      ],
      [
        'OpenAPI root',
        (api: APIRequestContext, headers: Headers) =>
          api.get(`${SUPABASE_URL}/rest/v1/`, { headers }),
        'swagger',
      ],
      ['GraphQL query', graphql('{usersCollection{edges{node{id}}}}'), student.id],
      ['GraphQL introspection', graphql('{__schema{queryType{name}}}'), 'queryType'],
    ] as const
    const send = async (run: (typeof transports)[number][1], token: string) => {
      const res = await run(request, {
        apikey: ANON_KEY as string,
        authorization: `Bearer ${token}`,
      })
      return {
        status: res.status(),
        text: `${res.headers()['content-range'] ?? ''} ${await res.text()}`,
      }
    }

    const { data, error } = await authClient().signInWithPassword({
      email: student.email,
      password: OLD_PASSWORD,
    })
    expect(error).toBeNull()
    for (const [name, run, expected] of transports) {
      const allowed = await send(run, data.session?.access_token as string)
      expect(allowed.status, `control: ${name}`).toBe(200)
      expect(allowed.text, `control: ${name}`).toContain(expected)
    }

    const byCode = await codeSession(student.email)
    const renewed = await renew(byCode)
    // The sign-in is live at the sign-in service, so only its method can refuse it.
    const live = await authClient().getUser(renewed.access_token)
    expect(live.data.user?.id).toBe(student.id)
    for (const session of [byCode, renewed]) {
      expect(readClaims(session).amr.map(({ method }) => method)).toEqual(['otp'])
      for (const [name, run, expected] of transports) {
        const refused = await send(run, session.access_token)
        expect(refused.status, name).toBe(401)
        expect(refused.text, name).not.toContain(expected)
      }
    }
  })

  test('VB: a renewal or a changed time does not make an old code sign-in recent', async ({
    browser,
  }) => {
    const { email } = await seedStudent('rt-vb-old-code')
    const open = async (session: Session) => {
      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
      contexts.push(context)
      const chunks = chunkValue(COOKIE_KEY, encodeSession({ ...session }))
      await context.addCookies(chunks.map((chunk) => ({ ...chunk, url: BASE_URL })))
      return context
    }
    const replay = async (context: BrowserContext, id: string) => {
      const res = await context.request.post(RESET_URL, {
        headers: buildReplayHeaders(ACTION_HEADERS, id, BASE_URL),
        data: JSON.stringify([{ password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }]),
        maxRedirects: 0,
      })
      return { body: await res.text(), redirect: res.headers()['x-action-redirect'] ?? '' }
    }

    const session = await codeSession(email)
    const recentPage = await (await open(session)).newPage()
    const watch = watchServerActions(recentPage)
    await recentPage.goto(RESET_URL)
    await expect(recentPage.getByLabel('New password', { exact: true })).toBeVisible()
    await expect
      .poll(async () => (await watch.settle()).has('resetOwnPassword'), { timeout: 20_000 })
      .toBe(true)
    const id = (await watch.settle()).get('resetOwnPassword') as string

    makeOld(session, 11)
    const old = await renew(session)
    const age = Date.now() / 1000 - (readClaims(old).amr[0]?.timestamp ?? 0)
    expect(age).toBeGreaterThan(600)

    const forged = await replay(await open(withRecentTime(old)), id)
    expect(forged.body).toContain('"ok":false')
    expect(await signInErrorCode(email, NEW_PASSWORD)).toBe('invalid_credentials')

    const byPage = await open(old)
    const page = await byPage.newPage()
    // The sign-out of this device ends the sign-in at the server too, so the action goes first.
    const byAction = await open(old)
    const refused = await replay(byAction, id)
    expect(refused.redirect).toContain('/?error=reset_expired')
    expect(await readAuthSession(byAction)).toBeNull()
    expect(await signInErrorCode(email, NEW_PASSWORD)).toBe('invalid_credentials')
    expect(await signInErrorCode(email, OLD_PASSWORD)).toBeNull()

    await page.goto(RESET_URL)
    await expect(page).toHaveURL('/?error=reset_expired')
    expect(await readAuthSession(byPage)).toBeNull()

    // CONTROL: the same request with a recent code sign-in changes the password.
    const accepted = await replay(await open(await codeSession(email)), id)
    expect(accepted.redirect).toContain('/auth/reset-password/changed')
    expect(await signInErrorCode(email, NEW_PASSWORD)).toBeNull()
    expect(await signInErrorCode(email, OLD_PASSWORD)).toBe('invalid_credentials')
  })
})
