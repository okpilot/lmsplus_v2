/**
 * Red Team Spec: a student forges the server day of the date of birth forms (#1405) — Vector UM
 *
 * Surface: the form on /app/settings takes the latest date of its check from GET /api/version.
 *     Without an answer it has no latest date. The form on /identity asks for no server time and
 *     leaves the limit to its server action.
 *
 * UM (input-injection): on /app/settings the student rewrites the answer to the year 2099, or blocks
 *     it. From both forms a future date goes out: with the form, with a replayed action and straight
 *     to the table. Expected: the server refuses each one; the stored date, its confirmation and the
 *     change records stay. CONTROL: from the same page a past date lands, and `savedAt` is the real
 *     time.
 *
 * Hermetic: a throwaway student; beforeEach resets the identity, afterEach soft-deletes the changes.
 *
 * Status: Expected to PASS.
 */

import { expect, type Page, type Response, test } from '@playwright/test'
import { TEST_IDENTITY } from '@repo/db/test-identity'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedConsentIfAbsent } from './helpers/seed-consent'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'
import { postServerAction, signInViaForm } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const MARKER = 'redteam-forged-day'
const STU = { email: `${MARKER}-stu@lmsplus.local`, password: `${MARKER}-stu-2026!` }
const FORGED_NOW = Date.UTC(2099, 0, 1)
const FUTURE = '2098-05-06'
const AFTER_FORGED_DAY = '2100-05-06'
const PAST = '1992-03-04'
const SETTINGS = { path: '/app/settings', button: 'Save', confirmed: true }
const IDENTITY = { path: '/identity', button: 'Continue', confirmed: false }
const RULE = 'Enter a date from 1 January 1900 to today.'

test.describe('Red Team: forged server day on the date of birth forms (UM)', () => {
  test.setTimeout(120_000)

  let admin: ReturnType<typeof getAdminClient>
  let stuId: string

  async function setIdentity(confirmed: boolean): Promise<void> {
    const { data, error } = await admin
      .from('users')
      .update(confirmed ? TEST_IDENTITY : { date_of_birth: null, date_of_birth_confirmed_at: null })
      .eq('id', stuId)
      .select('id')
    if (error || data.length !== 1) throw new Error(`identity: ${error?.message ?? '0 rows'}`)
  }

  async function stored() {
    const { data, error } = await admin
      .from('users')
      .select('date_of_birth, date_of_birth_confirmed_at')
      .eq('id', stuId)
      .single()
    if (error) throw new Error(`users: ${error.message}`)
    return data
  }

  async function changedDates(): Promise<unknown[]> {
    const { data, error } = await admin
      .from('user_identity_changes')
      .select('new_value')
      .eq('user_id', stuId)
      .eq('field', 'date_of_birth')
      .is('deleted_at', null)
    if (error) throw new Error(`changes: ${error.message}`)
    return data
  }

  async function clearChanges(): Promise<void> {
    const { error } = await admin
      .from('user_identity_changes')
      .update({ deleted_at: new Date().toISOString() })
      .eq('user_id', stuId)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`clear changes: ${error.message}`)
  }

  async function tamperClock(page: Page, how: 'forged' | 'blocked') {
    await page.route('**/api/version', async (route) => {
      if (how === 'blocked') return route.abort()
      const response = await route.fetch()
      const body = await response.json()
      return route.fulfill({ response, json: { ...body, now: FORGED_NOW } })
    })
  }

  /** Only a form that holds the forged day refuses a later date without a request. */
  async function expectForgedDay(page: Page) {
    const sent: string[] = []
    page.on('request', (r) => {
      if ('next-action' in r.headers()) sent.push(r.url())
    })
    await expect(async () => {
      sent.length = 0
      await page.getByLabel(/^date of birth/i).fill('')
      await page.getByLabel(/^date of birth/i).fill(AFTER_FORGED_DAY)
      await page.getByRole('button', { name: 'Save', exact: true }).click({ timeout: 1_000 })
      await expect(page.getByText(RULE)).toBeVisible({ timeout: 1_000 })
      expect(sent).toEqual([])
    }).toPass({ timeout: 20_000 })
  }

  async function sendDate(page: Page, date: string, button: string): Promise<Response> {
    const submit = page.getByRole('button', { name: button, exact: true })
    // A date that is typed before React runs on the page is lost.
    await expect(async () => {
      await page.getByLabel(/^date of birth/i).fill('')
      await page.getByLabel(/^date of birth/i).fill(date)
      await expect(submit).toBeEnabled({ timeout: 1_000 })
    }).toPass({ timeout: 20_000 })
    const sent = page.waitForResponse(
      (r) =>
        'next-action' in r.request().headers() && (r.request().postData() ?? '').includes(date),
    )
    await submit.click()
    return sent
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    stuId = await upsertUser(admin, STU.email, STU.password, await getEgmontOrgId(admin))
    await seedConsentIfAbsent(admin, stuId)
  })

  test.beforeEach(async () => {
    await setIdentity(true)
    await clearChanges()
  })

  test.afterEach(async () => {
    const results = await Promise.allSettled([setIdentity(true), clearChanges()])
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))
    if (failed.length > 0) throw new Error(`afterEach: ${failed.join('; ')}`)
  })

  for (const { title, how, path, button, confirmed } of [
    { title: 'with a forged server day', how: 'forged', ...SETTINGS },
    { title: 'with a blocked server day', how: 'blocked', ...SETTINGS },
    { title: 'from the identity step', how: null, ...IDENTITY },
  ] as const) {
    test(`UM: no future date of birth is stored ${title}`, async ({ page }) => {
      await signInViaForm(page, STU)
      await page.waitForURL('**/app/dashboard')
      await setIdentity(confirmed)
      const before = await stored()
      if (how) await tamperClock(page, how)
      await page.goto(path)
      if (how === 'forged') await expectForgedDay(page)

      const refused = await sendDate(page, FUTURE, button)
      expect(await refused.text()).toContain(`{"success":false,"error":"${RULE}"}`)
      await expect(page.getByText(RULE)).toBeVisible()

      const headers = refused.request().headers()
      for (const dateOfBirth of [FUTURE, '9999-12-31', `${PAST}\n`, [PAST], null]) {
        const body = await postServerAction(page.context().request, {
          url: `${BASE_URL}${path}`,
          headers,
          id: headers['next-action'] ?? '',
          origin: BASE_URL,
          arg: { dateOfBirth, now: FORGED_NOW, today: '2099-01-01' },
        })
        expect(body, JSON.stringify(dateOfBirth)).toContain('"success":false')
      }

      const student = await createAuthenticatedClient(STU.email, STU.password)
      const direct = await student
        .from('users')
        .update({ date_of_birth: FUTURE })
        .eq('id', stuId)
        .select('id')
      expect(direct.error?.message).toBe('invalid_input')
      expect(await stored()).toEqual(before)
      expect(await changedDates()).toEqual([])

      // CONTROL: a past date from the same page lands, with the real time of the server.
      const startedAt = Date.now()
      const saved = await sendDate(page, PAST, button)
      const savedAt = Number(/"success":true,"savedAt":(\d+)/.exec(await saved.text())?.[1])
      expect(savedAt).toBeGreaterThanOrEqual(startedAt)
      expect(savedAt).toBeLessThanOrEqual(Date.now())
      expect((await stored()).date_of_birth).toBe(PAST)
      expect(await changedDates()).toEqual([{ new_value: PAST }])
    })
  }
})
