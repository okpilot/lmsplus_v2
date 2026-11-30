/**
 * E2E spec — internal exam countdown honours quiz_sessions.extra_seconds (#1778).
 *
 * Lifecycle: student starts the exam (countdown on the base limit) -> service role grants
 * extra_seconds -> reload resumes the same URL with the countdown on limit + extra.
 *
 * Seed dependency: apps/web/scripts/seed-exam-eval.ts (same as internal-exam-resume.spec.ts).
 * Hermeticity: the sitting is created by `issueSittingCodeFor` (marked) and swept by
 * `cleanupE2eExamSittings`, which soft-deletes and ends the fixture session; extra_seconds
 * lives on that session row.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { SESSION_ID_URL, sessionIdFromUrl } from './helpers/quiz-session-id'
import { issueSittingCodeFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  getAdminClient,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/admin.json' })

const EXTRA_S = 1800
const CLOCK = /^(?:(\d+):)?(\d{2}):(\d{2})$/

function clockSeconds(text: string): number {
  const m = CLOCK.exec(text.trim())
  if (!m) throw new Error(`not a clock: "${text}"`)
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

async function readCountdownSeconds(page: Page): Promise<number> {
  const timer = page.locator('span.tabular-nums').filter({ hasText: CLOCK }).first()
  await expect(timer).toBeVisible({ timeout: 15_000 })
  return clockSeconds(await timer.innerText())
}

async function grantExtraSeconds(
  sessionId: string,
  extra: number,
): Promise<{ limit: number; startedAtMs: number }> {
  const { data, error } = await getAdminClient()
    .from('quiz_sessions')
    .update({ extra_seconds: extra })
    .eq('id', sessionId)
    .select('time_limit_seconds, started_at')
  if (error) throw new Error(`grantExtraSeconds: ${error.message}`)
  const limit = data?.[0]?.time_limit_seconds
  const startedAt = data?.[0]?.started_at
  if (typeof limit !== 'number' || typeof startedAt !== 'string') {
    throw new Error(`grantExtraSeconds: no timed row ${sessionId}`)
  }
  return { limit, startedAtMs: new Date(startedAt).getTime() }
}

/** Countdown read inside the window it can legally fall in: limit + extra - elapsed, with 2s render slack. */
async function expectCountdown(page: Page, startedAtMs: number, total: number) {
  const nowBefore = Date.now()
  const shown = await readCountdownSeconds(page)
  const nowAfter = Date.now()
  const elapsedBefore = (nowBefore - startedAtMs) / 1000
  const elapsedAfter = (nowAfter - startedAtMs) / 1000
  expect(shown).toBeGreaterThanOrEqual(total - elapsedAfter - 2)
  expect(shown).toBeLessThanOrEqual(total - elapsedBefore + 1)
}

async function startExam(context: BrowserContext, code: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto('/app/internal-exam')
  await page.getByTestId('start-button').first().click()
  await page.getByTestId('code-input').fill(code)
  await page.getByRole('checkbox', { name: /I have read and accept these conditions\./i }).click()
  await page.getByRole('button', { name: 'Start exam' }).click()
  await page.waitForURL(SESSION_ID_URL, { timeout: 15_000 })
  await expect(page.getByText(/Question \d/)).toBeVisible({ timeout: 10_000 })
  return page
}

test.describe('internal exam — extra seconds', () => {
  test.setTimeout(120_000)

  test.beforeEach(async () => {
    await cleanupInternalExamStudentActiveSessions(await signInAsAdmin())
    await cleanupE2eExamSittings()
  })

  test.afterEach(async () => {
    await cleanupE2eExamSittings()
  })

  test('countdown after reload runs on the time limit plus the granted extra seconds', async ({
    browser,
  }) => {
    const { code } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
    })
    const studentCtx = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    try {
      const page = await startExam(studentCtx, code)
      const sessionUrl = page.url()
      const sessionId = sessionIdFromUrl(sessionUrl)

      const before = await readCountdownSeconds(page)
      const { limit, startedAtMs } = await grantExtraSeconds(sessionId, EXTRA_S)
      expect(before).toBeLessThanOrEqual(limit)

      await page.reload()

      await expect(page).toHaveURL(sessionUrl)
      await expect(page.getByText(/Question \d/)).toBeVisible({ timeout: 15_000 })
      await expectCountdown(page, startedAtMs, limit + EXTRA_S)
    } finally {
      await studentCtx.close()
    }
  })

  test('session without extra seconds keeps the countdown within the time limit after reload', async ({
    browser,
  }) => {
    const { code } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
    })
    const studentCtx = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    try {
      const page = await startExam(studentCtx, code)
      const sessionUrl = page.url()
      const { limit, startedAtMs } = await grantExtraSeconds(sessionIdFromUrl(sessionUrl), 0)

      await page.reload()

      await expect(page).toHaveURL(sessionUrl)
      await expectCountdown(page, startedAtMs, limit)
    } finally {
      await studentCtx.close()
    }
  })
})
