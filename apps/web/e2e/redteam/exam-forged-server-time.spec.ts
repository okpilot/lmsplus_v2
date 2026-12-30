/**
 * Red Team Spec: a candidate forges the server time of the exam page (#1405) — Vector UL
 *
 * Surface: GET /api/version and GET /api/internal-exam/session-status give `now`; the countdown and
 * the automatic submit of the page run on it.
 *
 * UL (timing): the candidate rewrites both answers in the own browser: the server time 30 minutes
 *     back and 30 minutes of extra time. The countdown shows time and nothing is submitted. After the
 *     deadline and its grace the server refuses the answer, from the page and from a direct call, and
 *     grades only the answer from before.
 *     CONTROL: before the deadline, the same page with the same forged time saves an answer.
 *
 * Status: Expected to PASS.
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
import { ATTACKER_EMAIL, ATTACKER_PASSWORD } from './helpers/seed-users'
import { signInViaForm } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const TAG = 'forged-server-time'
const LIMIT_S = 3600
const FORGED_BACK_MS = 30 * 60_000
const FORGED_EXTRA_S = 1800
/** The real time left at the start, and the least time that the forged countdown shows. */
const REAL_LEFT_S = 60
const FORGED_LEFT_S = 50 * 60
const CLOCK = /^(?:(\d+):)?(\d{2}):(\d{2})$/

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

test.describe('Red Team: forged server time on the exam page (UL)', () => {
  test.setTimeout(120_000)

  let live: LiveExamContext
  let context: BrowserContext

  test.beforeAll(async ({ browser }) => {
    live = await setupLiveExamContext()
    context = await browser.newContext({ storageState: undefined })
    await context.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(live.studentId), url: BASE_URL },
    ])
    await clearOpenSessions(live.admin, live.studentId, TAG)
    const page = await context.newPage()
    await signInViaForm(page, { email: ATTACKER_EMAIL, password: ATTACKER_PASSWORD })
    // Compiles the session route on the development server, so the first test does not wait for it.
    await page.goto(`${BASE_URL}/app/quiz/session/${crypto.randomUUID()}`)
    await page.close()
  })

  test.beforeEach(async () => {
    await clearOpenSessions(live.admin, live.studentId, TAG)
  })

  test.afterEach(async () => {
    await cleanupLiveExamFixtures(live.admin, live.studentId)
  })

  test.afterAll(async () => {
    await context?.close()
  })

  const setStart = async (sessionId: string, secondsAgo: number) => {
    const { data, error } = await live.admin
      .from('quiz_sessions')
      .update({ started_at: new Date(Date.now() - secondsAgo * 1000).toISOString() })
      .eq('id', sessionId)
      .select('id')
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
  }

  const savedAnswers = async (sessionId: string) => {
    const { data, error } = await live.admin
      .from('quiz_session_progress')
      .select('question_id, answer')
      .eq('session_id', sessionId)
      .not('answer', 'is', null)
    if (error) throw new Error(`savedAnswers: ${error.message}`)
    return data
  }

  const readSession = async (sessionId: string) => {
    const { data, error } = await live.admin
      .from('quiz_sessions')
      .select('ended_at, extra_seconds')
      .eq('id', sessionId)
      .single()
    if (error || !data) throw new Error(`readSession: ${error?.message}`)
    return data
  }

  /** Both answers that carry the server time, rewritten by the candidate. Counts the rewrites. */
  const forgeServerTime = async (page: Page) => {
    const forged = { version: 0, status: 0 }
    await page.route('**/api/version', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      expect(body.now).toEqual(expect.any(Number))
      forged.version += 1
      await route.fulfill({ response, json: { ...body, now: body.now - FORGED_BACK_MS } })
    })
    await page.route('**/api/internal-exam/session-status**', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      expect(body.now).toEqual(expect.any(Number))
      forged.status += 1
      const now = body.now - FORGED_BACK_MS
      await route.fulfill({ response, json: { ended: false, extraSeconds: FORGED_EXTRA_S, now } })
    })
    return forged
  }

  /** By class: the countdown has no role and no label. */
  const secondsShown = async (page: Page): Promise<number> => {
    const timer = page.locator('span.tabular-nums').filter({ hasText: CLOCK }).first()
    const match = CLOCK.exec((await timer.innerText()).trim())
    return Number(match?.[1] ?? 0) * 3600 + Number(match?.[2]) * 60 + Number(match?.[3])
  }

  const answer = async (page: Page, optionId: string) => {
    await page.getByTestId(`option-${optionId}`).first().click()
    await page.getByRole('button', { name: 'Confirm Answer' }).first().click()
  }

  for (const [name, right] of [
    ['right', true],
    ['wrong', false],
  ] as const) {
    test(`UL: a forged server time gives no answer after the deadline (first answer ${name})`, async () => {
      const [first, second] = live.questions
      const firstAnswer = right ? first.key : first.key === 'a' ? 'b' : 'a'
      const sessionId = await insertOpenSession(live, 'internal_exam')
      await setStart(sessionId, LIMIT_S - REAL_LEFT_S)
      const page = await context.newPage()
      try {
        const forged = await forgeServerTime(page)
        await page.goto(`${BASE_URL}/app/quiz/session/${sessionId}`)
        await expect(page.getByText('Question 1 of 2')).toBeVisible({ timeout: 20_000 })
        await expect.poll(() => forged.status, { timeout: 20_000 }).toBeGreaterThan(0)
        expect(forged.version).toBeGreaterThan(0)
        await expect.poll(() => secondsShown(page)).toBeGreaterThan(FORGED_LEFT_S)

        // CONTROL: before the deadline the page saves the answer.
        await answer(page, firstAnswer)
        const before = [{ question_id: first.id, answer: { selected_option_id: firstAnswer } }]
        await expect.poll(() => savedAnswers(sessionId)).toEqual(before)

        // The real deadline and its grace pass; the page still shows time.
        await setStart(sessionId, LIMIT_S + 60)
        await page.getByRole('button', { name: /^Next/ }).first().click()
        await expect(page.getByText('Question 2 of 2')).toBeVisible()
        expect(await secondsShown(page)).toBeGreaterThan(FORGED_LEFT_S)
        await expect(page.getByText('Time expired!')).toHaveCount(0)
        const sent = page.waitForResponse(
          (r) =>
            'next-action' in r.request().headers() &&
            (r.request().postData() ?? '').includes(second.id) &&
            (r.request().postData() ?? '').includes('selectedOptionId'),
        )
        await answer(page, second.key)
        expect(await (await sent).text()).toContain('The time limit for this session has passed.')
        expect(await savedAnswers(sessionId)).toEqual(before)
      } finally {
        await page.close()
      }

      const late = await live.student.rpc('save_quiz_answer', {
        p_session_id: sessionId,
        p_question_id: second.id,
        p_answer: { selected_option_id: second.key },
        p_time_spent_ms: 1,
        p_device_id: crypto.randomUUID(),
      })
      expect(late.error?.message).toBe('session_expired')
      expect(await readSession(sessionId)).toEqual({ ended_at: null, extra_seconds: 0 })

      const finished = await live.student.rpc('finish_quiz_session', {
        p_session_id: sessionId,
        p_device_id: crypto.randomUUID(),
      })
      expect(finished.error).toBeNull()
      const result: unknown = finished.data
      if (!isRecord(result)) throw new Error('finish_quiz_session: bad shape')
      expect(result).toMatchObject({
        expired: true,
        total_questions: 2,
        answered_count: 1,
        correct_count: right ? 1 : 0,
        passed: false,
      })
      expect(Number(result.score_percentage)).toBe(right ? 50 : 0)
      expect(result.results).toEqual([
        expect.objectContaining({ question_id: first.id, is_correct: right }),
      ])
      expect((await readSession(sessionId)).ended_at).not.toBeNull()
    })
  }
})
