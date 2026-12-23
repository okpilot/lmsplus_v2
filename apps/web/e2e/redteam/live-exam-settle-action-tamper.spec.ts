/**
 * Red Team Spec: settleOverdueInternalExam with a tampered session id (Vector SN, #2207)
 *
 * SN (idor): on /app/exam-running the attacker rewrites the hidden `sessionId` of the settle form
 * to the victim's overdue internal exam, then to an unknown id, and submits.
 * Expected: the same outcome for both ids (the block page again, no alert); the victim row stays
 * open; no internal_exam.expired audit row for the victim session.
 * CONTROL: the attacker's own id settles the attacker's exam, opens its report and writes one
 * internal_exam.expired audit row.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'
import { ATTACKER_EMAIL, ATTACKER_PASSWORD, seedRedTeamUsers } from './helpers/seed-users'
import { signInViaForm } from './server-action-capture'

const TAG = 'live-exam-settle-action-tamper'
const BASE_URL = 'http://localhost:3000'
const EVENT = 'internal_exam.expired'
const EXAM_RUNNING = /\/app\/exam-running$/
const UNKNOWN_ID = '00000000-0000-4000-a000-00000000e5e5'

test.describe('Red Team: settleOverdueInternalExam session id tamper (SN)', () => {
  test.setTimeout(120_000)

  let ctx: LiveExamContext
  let victimId: string
  let browserCtx: BrowserContext | undefined

  test.beforeAll(async () => {
    ctx = await setupLiveExamContext()
    ;({ victimUserId: victimId } = await seedRedTeamUsers())
  })

  test.afterEach(async () => {
    await browserCtx?.close()
    browserCtx = undefined
    await cleanupLiveExamFixtures(ctx.admin, ctx.studentId)
  })

  /** An overdue internal exam of `studentId` over the context questions; returns its id. */
  const insertOverdueFor = async (studentId: string): Promise<string> => {
    const id = await insertOpenSession(ctx, 'internal_exam')
    const { error } = await ctx.admin
      .from('quiz_sessions')
      .update({
        student_id: studentId,
        started_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      })
      .eq('id', id)
    if (error) throw new Error(`insertOverdueFor: ${error.message}`)
    return id
  }

  const endedAt = async (id: string): Promise<string | null> => {
    const { data, error } = await ctx.admin
      .from('quiz_sessions')
      .select('ended_at')
      .eq('id', id)
      .single()
    if (error || !data) throw new Error(`endedAt ${id}: ${error?.message}`)
    return data.ended_at as string | null
  }

  const expiredRows = async (id: string): Promise<string[]> => {
    const { data, error } = await ctx.admin
      .from('audit_events')
      .select('actor_id')
      .eq('event_type', EVENT)
      .eq('resource_id', id)
    if (error) throw new Error(`audit ${id}: ${error.message}`)
    return (data ?? []).map((r) => r.actor_id as string)
  }

  /** Rewrites the hidden session id, submits the form and waits for the action response. */
  const submitWith = async (page: Page, sessionId: string): Promise<void> => {
    await page
      .locator('input[name="sessionId"]')
      .evaluate((el, v) => ((el as HTMLInputElement).value = v), sessionId)
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().startsWith(BASE_URL)),
      page.getByRole('button', { name: 'Show my result' }).click(),
    ])
  }

  test('SN: a tampered session id neither settles the victim exam nor tells it from an unknown id', async ({
    browser,
  }) => {
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
    await clearOpenSessions(ctx.admin, victimId, TAG)
    browserCtx = await browser.newContext({ storageState: undefined })
    await browserCtx.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(ctx.studentId), url: BASE_URL },
    ])
    const page = await browserCtx.newPage()
    await signInViaForm(page, { email: ATTACKER_EMAIL, password: ATTACKER_PASSWORD })

    const victimSession = await insertOverdueFor(victimId)
    const ownSession = await insertOverdueFor(ctx.studentId)
    for (const target of [victimSession, UNKNOWN_ID]) {
      await page.goto('/app/exam-running')
      await expect(page.getByText('Your exam time is over.')).toBeVisible()
      await submitWith(page, target)
      await expect(page, target).toHaveURL(EXAM_RUNNING)
      await expect(page.getByText('Your exam time is over.')).toBeVisible()
      await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
    }
    expect(await endedAt(victimSession)).toBeNull()
    expect(await expiredRows(victimSession)).toEqual([])
    expect(await endedAt(ownSession)).toBeNull()

    // CONTROL: the attacker's own id settles the attacker's exam and opens its report.
    await page.goto('/app/exam-running')
    await page.getByRole('button', { name: 'Show my result' }).click()
    await expect(page).toHaveURL(new RegExp(`/app/internal-exam/report\\?session=${ownSession}$`), {
      timeout: 30_000,
    })
    expect(await endedAt(ownSession)).not.toBeNull()
    expect(await expiredRows(ownSession)).toEqual([ctx.studentId])
    expect(await endedAt(victimSession)).toBeNull()
  })
})
