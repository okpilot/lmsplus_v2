/**
 * Red Team Spec: admin syllabus Server Action replayed by a student (Vector RR, #1168)
 *
 * The proxy 307 for non-admins on /app/admin/* no longer exists (#1536): `requireAdmin()` inside
 * each admin action is the only application-level gate (RLS `admin_update_subjects` also
 * refuses), and it `redirect()`s. Attack: a student replays the admin's captured `upsertSubject`
 * request (UPDATE of a fixture subject's name) posted to (a) the admin syllabus page and
 * (b) /app/dashboard.
 * Expected, per URL: with redirects not followed, `x-action-redirect` contains /app/dashboard
 * (the action ran and `requireAdmin()` redirected); with redirects followed (`maxRedirects: 5`),
 * no `"success":true`; the name re-read through the service role is unchanged. No HTTP 3xx is
 * expected today (Server Actions redirect through the `x-action-redirect` header); `maxRedirects: 5`
 * is the regression guard #1168 asks for should a 3xx return.
 * CONTROL: the admin's identical replay on both URLs changes the name each time (distinct names).
 *
 * Hermetic: one subject with an E2E_REDTEAM_SYLLABUS_CODE_PREFIX code; afterAll soft-deletes that
 * row by id through the service role. Seeded subjects are never touched.
 */

import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { E2E_REDTEAM_SYLLABUS_CODE_PREFIX } from './helpers/seed-markers'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedRedTeamAdmin,
  seedRedTeamUsers,
} from './helpers/seed-users'
import {
  buildReplayHeaders,
  postServerAction,
  signInViaForm,
  watchServerActions,
} from './server-action-capture'

type Admin = ReturnType<typeof getAdminClient>

const BASE_URL = 'http://localhost:3000'
const SYLLABUS_URL = `${BASE_URL}/app/admin/syllabus`
const DASHBOARD_URL = `${BASE_URL}/app/dashboard`
// Subject code is max 10 chars: prefix (6) + 4.
const CODE = `${E2E_REDTEAM_SYLLABUS_CODE_PREFIX}${crypto.randomUUID().slice(0, 4).toUpperCase()}`
const FOLLOW = 5

async function signedInContext(
  browser: Browser,
  userId: string,
  creds: { email: string; password: string },
): Promise<BrowserContext> {
  const ctx = await browser.newContext({ storageState: undefined })
  await ctx.addCookies([
    { name: CONSENT_COOKIE, value: buildConsentCookieValue(userId), url: BASE_URL },
  ])
  const page = await ctx.newPage()
  await signInViaForm(page, creds)
  await page.close()
  return ctx
}

async function subjectName(admin: Admin, id: string): Promise<string> {
  const { data, error } = await admin.from('easa_subjects').select('name').eq('id', id).single()
  if (error || !data) throw new Error(`subject re-read: ${error?.message ?? 'no row'}`)
  return data.name
}

test.describe('Red Team: admin syllabus action replay (RR)', () => {
  test.setTimeout(120_000)

  let admin: Admin
  let adminCtx: BrowserContext
  let studentCtx: BrowserContext
  let headers: Record<string, string>
  let actionId: string
  let subjectId: string
  let baseline: string

  const arg = (name: string) => ({
    id: subjectId,
    code: CODE,
    name,
    short: 'RTS',
    sort_order: 9000,
  })
  const invoke = (ctx: BrowserContext, url: string, name: string) =>
    postServerAction(ctx.request, {
      url,
      headers,
      id: actionId,
      origin: BASE_URL,
      arg: arg(name),
      maxRedirects: FOLLOW,
    })

  test.beforeAll(async ({ browser }) => {
    admin = getAdminClient()
    const att = await seedRedTeamUsers()
    const a = await seedRedTeamAdmin()
    const ins = await admin
      .from('easa_subjects')
      .insert({ code: CODE, name: `${CODE} subject`, short: 'RTS', sort_order: 9000 })
      .select('id')
      .single()
    if (ins.error || !ins.data) throw new Error(`seed subject: ${ins.error?.message ?? 'no row'}`)
    subjectId = ins.data.id

    adminCtx = await signedInContext(browser, a.adminUserId, {
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
    })
    const page = await adminCtx.newPage()
    const watch = watchServerActions(page)
    await page.goto('/app/admin/syllabus')
    const header = page
      .getByRole('button', { name: `Toggle ${CODE} ${CODE} subject` })
      .locator('..')
    await expect(header).toBeVisible({ timeout: 15_000 })
    await header.getByRole('button', { name: 'Edit subject' }).click()
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(`${CODE} captured`)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText(`Subject "${CODE}" updated`)).toBeVisible({ timeout: 15_000 })
    const ids = await watch.settle()
    await page.close()
    const h = watch.headers()
    const id = ids.get('upsertSubject')
    if (!h || !id) throw new Error(`actions not captured: ${[...ids.keys()]}`)
    expect(h['next-action']).toBe(id)
    headers = h
    actionId = id
    baseline = await subjectName(admin, subjectId)
    expect(baseline).toBe(`${CODE} captured`)

    studentCtx = await signedInContext(browser, att.attackerUserId, {
      email: ATTACKER_EMAIL,
      password: ATTACKER_PASSWORD,
    })
  })

  test.afterAll(async () => {
    for (const ctx of [adminCtx, studentCtx]) await ctx?.close().catch(() => {})
    if (!subjectId) return
    const { data, error } = await admin
      .from('easa_subjects')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', subjectId)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`cleanup subject: ${error.message}`)
    if (data?.length !== 1) throw new Error(`cleanup subject: ${data?.length ?? 0} rows`)
  })

  test('RR: a student replay of upsertSubject leaves the name unchanged; the admin replay changes it', async () => {
    for (const url of [SYLLABUS_URL, DASHBOARD_URL]) {
      // Redirects not followed: requireAdmin() answers with a redirect to the dashboard.
      expect(await subjectName(admin, subjectId), url).toBe(baseline)
      const probe = await studentCtx.request.post(url, {
        headers: buildReplayHeaders(headers, actionId, BASE_URL),
        data: JSON.stringify([arg(`${CODE} probe`)]),
        maxRedirects: 0,
      })
      expect(probe.headers()['x-action-redirect'], url).toContain('/app/dashboard')
      expect(await subjectName(admin, subjectId), url).toBe(baseline)

      // Redirects followed.
      const body = await invoke(studentCtx, url, `${CODE} attacked`)
      expect(body, url).not.toContain('"success":true')
      expect(await subjectName(admin, subjectId), url).toBe(baseline)
    }

    // CONTROL: the admin's identical replay changes the name on both URLs.
    for (const [i, url] of [SYLLABUS_URL, DASHBOARD_URL].entries()) {
      const name = `${CODE} control ${i}`
      const okBody = await invoke(adminCtx, url, name)
      expect(okBody, url).toContain('"success":true')
      expect(await subjectName(admin, subjectId), url).toBe(name)
    }
  })
})
