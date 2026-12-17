/**
 * Red Team Spec: admin syllabus Server Action replayed by a student (Vector RR, #1168)
 *
 * The proxy 307 for non-admins on /app/admin/* no longer exists (#1536): `requireAdmin()` inside
 * each admin action is the only gate, and it `redirect()`s. Attack: a student replays the admin's
 * captured `upsertSubject` request (UPDATE of a fixture subject's name) posted to (a) the admin
 * syllabus page and (b) /app/dashboard, redirects FOLLOWED.
 * Expected: no `"success":true`; the name re-read through the service role is unchanged.
 * CONTROL: the admin's identical replay changes the name.
 *
 * Hermetic: one subject with an E2E_REDTEAM_SYLLABUS_CODE_PREFIX code; afterAll soft-deletes it
 * through cleanupE2eSyllabus. Seeded subjects are never touched.
 */

import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { cleanupE2eSyllabus } from '../helpers/syllabus-cleanup'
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
    await cleanupE2eSyllabus()
  })

  test('RR: a student replay of upsertSubject leaves the name unchanged; the admin replay changes it', async () => {
    // Observed refusal shape, redirects not followed.
    const probe = await studentCtx.request.post(SYLLABUS_URL, {
      headers: buildReplayHeaders(headers, actionId, BASE_URL),
      data: JSON.stringify([arg(`${CODE} probe`)]),
      maxRedirects: 0,
    })
    console.log(
      `RR refusal: status=${probe.status()} x-action-redirect=${probe.headers()['x-action-redirect'] ?? ''} location=${probe.headers().location ?? ''}`,
    )
    expect(await subjectName(admin, subjectId)).toBe(baseline)

    for (const url of [SYLLABUS_URL, DASHBOARD_URL]) {
      const body = await invoke(studentCtx, url, `${CODE} attacked`)
      expect(body, url).not.toContain('"success":true')
      expect(await subjectName(admin, subjectId), url).toBe(baseline)
    }

    // CONTROL: the admin's identical replay changes the name.
    const okBody = await invoke(adminCtx, SYLLABUS_URL, `${CODE} control`)
    expect(okBody).toContain('"success":true')
    expect(await subjectName(admin, subjectId)).toBe(`${CODE} control`)
  })
})
