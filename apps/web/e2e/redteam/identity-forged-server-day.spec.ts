/**
 * Red Team Spec: a student forges the server day of the date of birth forms (#1405) — Vector UM
 *
 * Surface: the forms on /app/settings and /identity take their latest date from GET /api/version.
 *     Without an answer they have no latest date.
 *
 * UM (input-injection): the student rewrites the answer to the year 2099, or blocks it, and sends a
 *     future date from the form, with a replayed action and straight to the table. Expected: the
 *     server refuses each one; the stored date, its confirmation and the change records stay.
 *     CONTROL: from the same page a past date lands, and `savedAt` is the real time.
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
const PAST = '1992-03-04'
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

  /** Counts the questions for the server time from the page `path` that the student tampers with. */
  async function tamperClock(page: Page, how: 'forged' | 'blocked', path: string) {
    const seen = { count: 0 }
    await page.route('**/api/version', async (route) => {
      if (route.request().headers().referer === `${BASE_URL}${path}`) seen.count += 1
      if (how === 'blocked') return route.abort()
      const response = await route.fetch()
      const body = await response.json()
      return route.fulfill({ response, json: { ...body, now: FORGED_NOW } })
    })
    return seen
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

  for (const [how, latest] of [
    ['forged', '2099-01-01'],
    ['blocked', null],
  ] as const) {
    for (const [path, button, confirmed] of [
      ['/app/settings', 'Save', true],
      ['/identity', 'Continue', false],
    ] as const) {
      test(`UM: a ${how} server day stores no future date of birth from ${path}`, async ({
        page,
      }) => {
        await signInViaForm(page, STU)
        await page.waitForURL('**/app/dashboard')
        await setIdentity(confirmed)
        const before = await stored()
        const clock = await tamperClock(page, how, path)
        await page.goto(path)
        const field = page.getByLabel(/^date of birth/i)
        await expect.poll(() => clock.count, { timeout: 20_000 }).toBeGreaterThan(0)
        // The tampering works: the form has the forged latest date, or none.
        await expect.poll(() => field.getAttribute('max')).toBe(latest)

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
  }
})
