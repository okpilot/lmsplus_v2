/**
 * Red Team Spec: forged session cookie at /auth/login-complete (#2307) — Vector UJ
 *
 * The attacker keeps a real session and changes only its access token and its `user` object, so
 * that both name the victim. The route must take the identity from the sign-in service, not from
 * the cookie: the answer is a redirect to `/`, without a consent cookie and without a
 * `student.login` event for the victim or the attacker.
 *
 * CONTROL: the unchanged session passes the route and writes one `student.login` event.
 *
 * `record_login` writes one event in 60 seconds for each user. So each run makes two new users,
 * and the forged requests come before the control. The session comes from the sign-in service
 * directly, so no earlier event exists. `audit_events` is append-only: the event of the control
 * stays, and the clean-up soft-deletes the users.
 *
 * Status: Expected to PASS.
 */

import { type Browser, expect, test } from '@playwright/test'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { chunkValue, encodeSession } from './helpers/force-token-refresh'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'

const BASE_URL = 'http://localhost:3000'
const MARKER = 'redteam-uj'
const PASSWORD = 'redteam-uj-2026!'
const SUPABASE_HOST = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321')
  .hostname
// supabase-js derives the cookie name from the first part of the host name.
const AUTH_COOKIE = `sb-${SUPABASE_HOST.split('.')[0]}-auth-token`

const encodePart = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf-8').toString('base64url')
const decodePart = (s: string | undefined): Record<string, unknown> =>
  JSON.parse(Buffer.from(s ?? '', 'base64url').toString('utf-8'))

/** One GET of the route from a new browser context that holds only the given session. */
async function completeLogin(browser: Browser, session: Record<string, unknown>) {
  const context = await browser.newContext({ storageState: undefined })
  try {
    await context.addCookies(
      chunkValue(AUTH_COOKIE, encodeSession(session)).map((c) => ({ ...c, url: BASE_URL })),
    )
    const res = await context.request.get(`${BASE_URL}/auth/login-complete`, { maxRedirects: 0 })
    const target = new URL(res.headers().location ?? '', BASE_URL)
    const names = (await context.cookies()).map((c) => c.name)
    return {
      status: res.status(),
      target: target.pathname + target.search,
      consentCookie: names.includes(CONSENT_COOKIE),
    }
  } finally {
    await context.close()
  }
}

/** The users with a `student.login` event, one entry for each event. */
async function readLogins(userIds: string[]): Promise<string[]> {
  const { data, error } = await getAdminClient()
    .from('audit_events')
    .select('actor_id')
    .eq('event_type', 'student.login')
    .in('actor_id', userIds)
  if (error) throw new Error(`readLogins: ${error.message}`)
  return data.map((row) => String(row.actor_id))
}

test.describe('Red Team: forged session at /auth/login-complete (UJ)', () => {
  test.setTimeout(60_000)

  const userIds: string[] = []

  test.afterEach(async () => {
    const ids = userIds.splice(0)
    if (ids.length === 0) return
    const { data, error } = await getAdminClient()
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', ids)
      .select('id')
    if (error) throw new Error(`UJ cleanup: ${error.message}`)
    if (data.length !== ids.length) throw new Error(`UJ cleanup: ${data.length} of ${ids.length}`)
  })

  test('UJ: a forged session goes to the login page and records no sign-in', async ({
    browser,
  }) => {
    const admin = getAdminClient()
    const orgId = await getEgmontOrgId(admin)
    const stamp = Date.now()
    const attackerEmail = `${MARKER}-attacker-${stamp}@lmsplus.local`
    const attackerId = await upsertUser(admin, attackerEmail, PASSWORD, orgId)
    userIds.push(attackerId)
    const victimEmail = `${MARKER}-victim-${stamp}@lmsplus.local`
    const victimId = await upsertUser(admin, victimEmail, PASSWORD, orgId)
    userIds.push(victimId)

    const client = await createAuthenticatedClient(attackerEmail, PASSWORD)
    const { data } = await client.auth.getSession()
    if (!data.session) throw new Error('no session after sign-in')
    const session = { ...data.session }

    const [head, body, signature] = session.access_token.split('.')
    const header = decodePart(head)
    const payload = decodePart(body)
    expect(header.alg).toBe('ES256')
    expect(payload.sub).toBe(attackerId)

    const victimPayload = encodePart({ ...payload, sub: victimId })
    const forged: Array<[string, string]> = [
      ['changed user id', `${head}.${victimPayload}.${signature}`],
      ['no signature', `${encodePart({ alg: 'none', typ: 'JWT' })}.${victimPayload}.`],
      [
        'unknown key id with line breaks',
        `${encodePart({ ...header, kid: 'x\n[login-complete] forged\n' })}.${victimPayload}.${signature}`,
      ],
    ]
    for (const [label, accessToken] of forged) {
      const answer = await completeLogin(browser, {
        ...session,
        access_token: accessToken,
        user: { ...session.user, id: victimId, email: victimEmail },
      })
      expect(answer, label).toEqual({ status: 307, target: '/', consentCookie: false })
    }
    expect(await readLogins([attackerId, victimId])).toEqual([])

    // CONTROL: the unchanged session passes the route (no consent yet) and records one sign-in.
    expect(await completeLogin(browser, session)).toEqual({
      status: 307,
      target: '/consent',
      consentCookie: false,
    })
    expect(await readLogins([attackerId, victimId])).toEqual([attackerId])
  })
})
