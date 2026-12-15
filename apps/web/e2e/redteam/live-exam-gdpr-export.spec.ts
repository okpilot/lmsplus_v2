/**
 * Red Team Spec: exportMyData Server Action during a live internal exam (#1397) — QY
 *
 * QY (sibling-guard-gap): a student replays the captured export action while an internal exam is
 *     live → refused with no history in the body.
 *     CONTROL: the same replay returns the history once the exam row is gone.
 */

import { type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  seedEndedPractice,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'
import { ATTACKER_EMAIL, ATTACKER_PASSWORD } from './helpers/seed-users'
import { postServerAction, signInViaForm, watchServerActions } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const SETTINGS_URL = `${BASE_URL}/app/settings`
const TAG = 'live-exam-gdpr-export'

test.describe('Red Team: exportMyData during a live internal exam (#1397)', () => {
  test.setTimeout(120_000)

  let ctx: LiveExamContext
  let browserCtx: BrowserContext
  let cap: { headers: Record<string, string>; id: string }

  test.beforeAll(async ({ browser }) => {
    ctx = await setupLiveExamContext()
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
    browserCtx = await browser.newContext({ storageState: undefined })
    await browserCtx.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(ctx.studentId), url: BASE_URL },
    ])
    const page = await browserCtx.newPage()
    await signInViaForm(page, { email: ATTACKER_EMAIL, password: ATTACKER_PASSWORD })
    const watch = watchServerActions(page)
    await page.goto(SETTINGS_URL)
    await page.getByRole('button', { name: 'Export My Data' }).click()
    await expect.poll(() => watch.headers() !== undefined, { timeout: 15_000 }).toBe(true)
    const id = (await watch.settle()).get('exportMyData')
    const headers = watch.headers()
    await page.close()
    if (!headers || !id) throw new Error('exportMyData action not captured')
    cap = { headers, id }
  })

  test.afterAll(async () => {
    await browserCtx?.close()
  })

  test.afterEach(async () => {
    await cleanupLiveExamFixtures(ctx.admin, ctx.studentId)
  })

  const invoke = () =>
    postServerAction(browserCtx.request, {
      url: SETTINGS_URL,
      headers: cap.headers,
      id: cap.id,
      origin: BASE_URL,
      arg: {},
    })

  test('QY: the data export is refused while an internal exam is live', async () => {
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
    const endedId = await seedEndedPractice(ctx)
    const liveId = await insertOpenSession(ctx, 'internal_exam')

    const refused = await invoke()
    expect(refused).toContain('"success":false')
    expect(refused).toContain('while an internal exam is running')
    expect(refused).not.toContain(endedId)
    expect(refused).not.toContain('"selected_option_id"')

    // CONTROL: the same replay exports the ended session and its answers with no live exam.
    const { error } = await ctx.admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', liveId)
    expect(error).toBeNull()
    const open = await invoke()
    expect(open).toContain('"success":true')
    expect(open).toContain(endedId)
    expect(open).toContain('"selected_option_id"')
  })
})
