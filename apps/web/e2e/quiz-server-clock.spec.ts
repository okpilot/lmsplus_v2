/**
 * E2E — #1405: the exam countdown runs on the clock of the server. The clock of the device is
 * 5 minutes wrong and is changed during the exam; the time left stays the one of the server.
 */

import { expect, type Page, test } from '@playwright/test'
import { clearQuizActiveSessionKeys } from './helpers/quiz-session'
import { SESSION_ID_URL, sessionIdFromUrl } from './helpers/quiz-session-id'
import { selectMode, subjectTrigger } from './helpers/subject-trigger'
import { cleanupStudentActiveSessions, getAdminClient, TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const CLOCK = /^(\d{2}):(\d{2})$/

/** Starts the seeded MET practice exam. */
async function startPracticeExam(page: Page): Promise<void> {
  await page.goto('/app/quiz')
  await selectMode(page, 'Practice Exam')
  await subjectTrigger(page, 'Practice Exam').click()
  await page.locator('[data-testid="subject-option"]').filter({ hasText: '050' }).first().click()
  await page.getByRole('button', { name: 'Start Practice Exam' }).click()
  await page.waitForURL(SESSION_ID_URL, { timeout: 15_000 })
  await expect(page.getByText(/^Question 1 of/)).toBeVisible({ timeout: 10_000 })
}

async function readSessionTimes(sessionId: string): Promise<{ startedAt: number; limit: number }> {
  const { data, error } = await getAdminClient()
    .from('quiz_sessions')
    .select('started_at, time_limit_seconds')
    .eq('id', sessionId)
    .single()
  if (error) throw new Error(`readSessionTimes: ${error.message}`)
  return { startedAt: new Date(data.started_at).getTime(), limit: Number(data.time_limit_seconds) }
}

/** The countdown shows limit minus the time that passed at the server, within 2.5 s. */
async function expectServerTimeLeft(page: Page, times: { startedAt: number; limit: number }) {
  // By class: the countdown has no role and no label.
  const timer = page.locator('span.tabular-nums').filter({ hasText: CLOCK }).first()
  await expect(async () => {
    const before = Date.now()
    const match = CLOCK.exec((await timer.innerText()).trim())
    const shown = Number(match?.[1]) * 60 + Number(match?.[2])
    const after = Date.now()
    expect(shown).toBeGreaterThanOrEqual(times.limit - (after - times.startedAt) / 1000 - 2.5)
    expect(shown).toBeLessThanOrEqual(times.limit - (before - times.startedAt) / 1000 + 2.5)
  }).toPass({ timeout: 5_000 })
}

test.describe('The exam countdown and a device whose clock is wrong', () => {
  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async ({ page }) => {
    await clearQuizActiveSessionKeys(page)
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  for (const [name, wrong] of [
    ['5 minutes slow', -5 * 60_000],
    ['5 minutes fast', 5 * 60_000],
  ] as const) {
    test(`shows the time left of the server when the device is ${name}`, async ({ page }) => {
      await page.clock.install({ time: Date.now() + wrong })
      await startPracticeExam(page)
      const times = await readSessionTimes(sessionIdFromUrl(page.url()))

      await expectServerTimeLeft(page, times)
      await expect(page.getByText('Time expired!')).toHaveCount(0)

      // The student changes the clock of the device during the exam.
      await page.clock.setSystemTime(Date.now() - wrong * 12)
      await expectServerTimeLeft(page, times)
      await expect(page.getByText('Time expired!')).toHaveCount(0)

      // After a reload the page knows only what the server tells it.
      await page.reload()
      await expect(page).toHaveURL(SESSION_ID_URL)
      await expectServerTimeLeft(page, times)
      await expect(page.getByText('Time expired!')).toHaveCount(0)
    })
  }
})
