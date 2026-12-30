/**
 * Red Team Spec — replay of the access token of an ended sign-in (#2397, mig 20261230000100).
 * An admin ends the sign-ins of the student (`end_sign_ins`); the JWT itself is not expired.
 *
 *   UN  the copied token at the Data API: GET, HEAD count=exact, a function, the OpenAPI root,
 *       GraphQL query and GraphQL introspection. Expected: 401, no row and no count.
 *   UO  the copied cookies at the route handlers outside the proxy matcher. Expected: 401
 *       `unauthenticated`.
 *   CONTROL (both): the same request with the same token or cookies answers 200 with the data
 *       before the sign-ins end.
 *
 * Hermetic: a throwaway student and admin. The student stays active, so only the ended sign-in can
 * refuse. Left behind: one append-only `user.sign_ins_ended` event for each test.
 */

import { type APIRequestContext, expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedConsentIfAbsent } from './helpers/seed-consent'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'
import { pickSubjectWithQuestions } from './helpers/seed-quiz'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''
const MARKER = 'redteam-ended-sign-in'
const STUDENT = { email: `${MARKER}-student@lmsplus.local`, password: `${MARKER}-student-2026!` }
const BOSS = { email: `${MARKER}-admin@lmsplus.local`, password: `${MARKER}-admin-2026!` }

test.describe('Red Team: token of an ended sign-in (UN, UO)', () => {
  test.setTimeout(150_000)

  let studentId: string
  let topicId: string
  let topicsUrl: string
  let boss: SupabaseClient

  const endSignIns = async () => {
    const { error } = await boss.rpc('end_sign_ins', { p_user_id: studentId })
    expect(error).toBeNull()
  }

  test.beforeAll(async () => {
    expect(SUPABASE_URL).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):54321/)
    const admin = getAdminClient()
    const orgId = await getEgmontOrgId(admin)
    studentId = await upsertUser(admin, STUDENT.email, STUDENT.password, orgId)
    await upsertUser(admin, BOSS.email, BOSS.password, orgId, 'admin')
    await seedConsentIfAbsent(admin, studentId)
    const picked = await pickSubjectWithQuestions(admin, { orgId })
    topicId = picked.topicId
    topicsUrl = `/api/quiz/topics?subjectId=${picked.subjectId}`
    boss = await createAuthenticatedClient(BOSS.email, BOSS.password)
  })

  test.afterEach(async () => {
    await endSignIns()
  })

  test('UN: every Data API transport refuses the copied token after the sign-in ended', async ({
    request,
  }) => {
    const client = await createAuthenticatedClient(STUDENT.email, STUDENT.password)
    const { data } = await client.auth.getSession()
    const headers = {
      apikey: ANON_KEY,
      authorization: `Bearer ${data.session?.access_token}`,
    }
    const ownRow = `${SUPABASE_URL}/rest/v1/users?select=id&id=eq.${studentId}`
    const graphql = (query: string) => (api: APIRequestContext) =>
      api.post(`${SUPABASE_URL}/graphql/v1`, { headers, data: { query } })
    // [transport, request, text that the live sign-in gets in the body or the count header]
    const transports = [
      ['GET', (api: APIRequestContext) => api.get(ownRow, { headers }), studentId],
      [
        'HEAD with a count',
        (api: APIRequestContext) =>
          api.head(ownRow, { headers: { ...headers, prefer: 'count=exact' } }),
        '0-0/1',
      ],
      [
        'function',
        (api: APIRequestContext) =>
          api.post(`${SUPABASE_URL}/rest/v1/rpc/is_admin`, { headers, data: {} }),
        'false',
      ],
      [
        'OpenAPI root',
        (api: APIRequestContext) => api.get(`${SUPABASE_URL}/rest/v1/`, { headers }),
        'swagger',
      ],
      ['GraphQL query', graphql('{usersCollection{edges{node{id}}}}'), studentId],
      ['GraphQL introspection', graphql('{__schema{queryType{name}}}'), 'queryType'],
    ] as const
    const send = async (run: (typeof transports)[number][1]) => {
      const res = await run(request)
      return {
        status: res.status(),
        text: `${res.headers()['content-range'] ?? ''} ${await res.text()}`,
      }
    }

    for (const [name, run, expected] of transports) {
      const live = await send(run)
      expect(live.status, `control: ${name}`).toBe(200)
      expect(live.text, `control: ${name}`).toContain(expected)
    }

    await endSignIns()

    for (const [name, run, expected] of transports) {
      const ended = await send(run)
      expect(ended.status, name).toBe(401)
      expect(ended.text, name).not.toContain(expected)
    }
  })

  test('UO: the route handlers refuse the copied cookies after the sign-in ended', async ({
    browser,
  }) => {
    const context = await browser.newContext({ storageState: undefined })
    try {
      const page = await context.newPage()
      await page.goto('/')
      await page.getByLabel('Email address').fill(STUDENT.email)
      await page.getByLabel('Password', { exact: true }).fill(STUDENT.password)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await page.waitForURL(/\/app\/dashboard(?:\?.*)?$/, { timeout: 60_000 })
      await page.close()
      await context.addCookies([
        {
          name: CONSENT_COOKIE,
          value: buildConsentCookieValue(studentId),
          url: 'http://localhost:3000',
        },
      ])
      const id = crypto.randomUUID()
      // The answer of a live sign-in: topics with data; an empty list or `not_found` for an unknown id.
      const routes = [
        [topicsUrl, 200, topicId],
        [`/api/quiz/comments?questionId=${id}`, 200, 'comments'],
        [`/api/internal-exam/session-status?sessionId=${id}`, 404, 'not_found'],
      ] as const

      for (const [url, status, text] of routes) {
        const live = await context.request.get(url)
        expect(live.status(), `control: ${url}`).toBe(status)
        expect(await live.text(), `control: ${url}`).toContain(text)
      }

      await endSignIns()

      for (const [url] of routes) {
        const ended = await context.request.get(url)
        expect(ended.status(), url).toBe(401)
        expect(await ended.json(), url).toEqual({ error: 'unauthenticated' })
      }
    } finally {
      await context.close()
    }
  })
})
