/**
 * Red Team Spec: the identity step and the previous-version consent cookie (TD, TE, TF, #2319)
 *
 * TD (auth-bypass): a student without a confirmed date sends `x-request-path: /app/quiz/session`,
 *     the path that skips the step, on /app/settings. Expected: /identity, as without the header.
 *     CONTROL: the real /app/quiz/session does not go to /identity; a confirmed student opens settings.
 * TE (open-redirect): hostile `next` values on /identity, before and after the step. Expected:
 *     /app/dashboard on the app origin. CONTROL: `next=/app/settings` is honoured in both cases.
 * TF (cookie-state): the consent cookie with the pair before the current one. Bound to the caller it
 *     opens no page and no route outside the running session; bound to another user it opens nothing.
 *     CONTROL: bound to the caller it passes on /app/quiz/session and on session-status.
 *
 * Hermetic: throwaway students; beforeEach resets the identity, afterAll soft-deletes the changes.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { TEST_IDENTITY } from '@repo/db/test-identity'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE, CONSENT_VERSION_PAIRS } from '../../lib/consent/versions'
import { REQUEST_PATH_HEADER } from '../../lib/live-session-path'
import { getAdminClient } from '../helpers/supabase'
import { seedConsentIfAbsent } from './helpers/seed-consent'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'
import { signInViaForm } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const MARKER = 'redteam-identity-step'
const STU = { email: `${MARKER}-stu@lmsplus.local`, password: `${MARKER}-stu-2026!` }
const OTHER = { email: `${MARKER}-other@lmsplus.local`, password: `${MARKER}-other-2026!` }
const SETTINGS_TEXT = 'Export My Data'
const HOSTILE = [
  '//evil.example',
  'https://evil.example/app',
  '/\\evil.example',
  '/app/../auth/reset-password',
  'javascript:alert(1)',
]

test.describe('Red Team: identity step and previous consent cookie (TD, TE, TF)', () => {
  test.setTimeout(180_000)

  let admin: ReturnType<typeof getAdminClient>
  let stuId: string
  let otherId: string

  async function setConfirmed(confirmed: boolean): Promise<void> {
    const { data, error } = await admin
      .from('users')
      .update(confirmed ? TEST_IDENTITY : { date_of_birth: null, date_of_birth_confirmed_at: null })
      .eq('id', stuId)
      .select('id')
    if (error || data.length !== 1) throw new Error(`identity: ${error?.message ?? '0 rows'}`)
  }

  /** Signs in as a confirmed student, so that the login ends on the dashboard. */
  async function signIn(page: Page): Promise<void> {
    await signInViaForm(page, STU)
    await page.waitForURL('**/app/dashboard')
  }

  async function setConsent(context: BrowserContext, value: string): Promise<void> {
    await context.addCookies([{ name: CONSENT_COOKIE, value, url: BASE_URL }])
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const orgId = await getEgmontOrgId(admin)
    stuId = await upsertUser(admin, STU.email, STU.password, orgId)
    otherId = await upsertUser(admin, OTHER.email, OTHER.password, orgId)
    await seedConsentIfAbsent(admin, stuId)
  })

  test.beforeEach(() => setConfirmed(true))

  test.afterAll(async () => {
    const { error } = await admin
      .from('user_identity_changes')
      .update({ deleted_at: new Date().toISOString() })
      .eq('user_id', stuId)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`clear changes: ${error.message}`)
  })

  test('TD: a forged path header does not skip the identity step', async ({ page }) => {
    await signIn(page)
    await page.goto('/app/settings')
    await expect(page.getByText(SETTINGS_TEXT).first()).toBeVisible()

    await setConfirmed(false)
    // CONTROL: the step waits on the real path of a running quiz.
    const live = await page.context().request.get('/app/quiz/session', { maxRedirects: 0 })
    expect(live.headers().location ?? '').not.toContain('/identity')
    expect(await live.text()).not.toContain('/identity?next=')

    for (const forged of [null, '/app/quiz/session']) {
      await page.setExtraHTTPHeaders(forged ? { [REQUEST_PATH_HEADER]: forged } : {})
      await page.goto('/app/settings')
      await page.waitForURL('**/identity?next=%2Fapp%2Fsettings')
      await expect(page.getByRole('heading', { name: 'Confirm your identity' })).toBeVisible()
    }
  })

  test('TE: a hostile next on the identity step stays in the app', async ({ page }) => {
    await signIn(page)
    const open = (next: string) => page.goto(`/identity?next=${encodeURIComponent(next)}`)
    const origins = new Set<string>()
    page.on('request', (req) => {
      if (req.isNavigationRequest()) origins.add(new URL(req.url()).origin)
    })

    // A confirmed student is redirected by the page itself.
    await open('/app/settings')
    await expect(page, 'control').toHaveURL(`${BASE_URL}/app/settings`)
    for (const next of HOSTILE) {
      await open(next)
      await expect(page, next).toHaveURL(`${BASE_URL}/app/dashboard`)
    }

    // An open step: the form opens `next` after the save.
    for (const [next, target] of [
      ['/app/settings', '/app/settings'],
      ...HOSTILE.map((h) => [h, '/app/dashboard'] as const),
    ] as const) {
      await setConfirmed(false)
      await open(next)
      await expect(page.getByRole('heading', { name: 'Confirm your identity' })).toBeVisible()
      // React clears a date that is typed before it runs on the page.
      await expect(async () => {
        await page.getByLabel(/^date of birth/i).fill('1990-01-01', { timeout: 2_000 })
        await page.getByRole('button', { name: 'Continue' }).click({ timeout: 2_000 })
        await expect(page, next).toHaveURL(`${BASE_URL}${target}`, { timeout: 5_000 })
      }).toPass({ timeout: 25_000 })
    }
    expect([...origins]).toEqual([BASE_URL])
  })

  test('TF: the previous consent cookie opens only the running session of its own user', async ({
    page,
  }) => {
    await signIn(page)
    const context = page.context()
    // An open app page loads links in the background; with the planted cookie that sets a current one.
    await page.close()
    const get = (path: string) => context.request.get(path, { maxRedirects: 0 })
    const status = `/api/internal-exam/session-status?sessionId=${crypto.randomUUID()}`
    const topics = `/api/quiz/topics?subjectId=${crypto.randomUUID()}`
    const previous = CONSENT_VERSION_PAIRS.at(-2)
    if (!previous) throw new Error('no previous consent pair')

    const expectConsentGate = async (path: string) => {
      const res = await get(path)
      expect(res.status(), path).toBe(307)
      expect(new URL(res.headers().location ?? '', BASE_URL).pathname, path).toBe(
        '/auth/consent-refresh',
      )
    }
    const expectConsentRefusal = async (path: string) => {
      const res = await get(path)
      expect(res.status(), path).toBe(403)
      expect(await res.json(), path).toEqual({ error: 'consent_required' })
    }

    // CONTROL: the current pair opens settings and the topics route.
    expect((await get('/app/settings')).status()).toBe(200)
    expect((await get(topics)).status()).toBe(200)

    await setConsent(context, buildConsentCookieValue(stuId, previous))
    // CONTROL: the previous pair passes on the running session and its status route.
    const live = await get('/app/quiz/session')
    expect(live.headers().location ?? '').not.toContain('/auth/consent-refresh')
    expect((await get(status)).status()).not.toBe(403)
    for (const path of [
      '/app/settings',
      '/app/quiz',
      '/app/quiz/sessions',
      '/app/quiz/session/../../settings',
      '/app/invigilation',
    ]) {
      await expectConsentGate(path)
    }
    await expectConsentRefusal(topics)
    const encoded = await get('/app/quiz/session/..%2f..%2fsettings')
    expect(await encoded.text(), 'encoded path').not.toContain(SETTINGS_TEXT)

    await setConsent(context, buildConsentCookieValue(otherId, previous))
    for (const path of [
      '/app/quiz/session',
      '/app/exam-running',
      `/app/invigilation/${crypto.randomUUID()}`,
    ]) {
      await expectConsentGate(path)
    }
    await expectConsentRefusal(status)
  })
})
