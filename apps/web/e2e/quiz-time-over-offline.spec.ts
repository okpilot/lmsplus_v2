import { expect, type Page, test } from '@playwright/test'
import { clearQuizActiveSessionKeys, readServerAnsweredCount } from './helpers/quiz-session'
import { selectMode, subjectTrigger } from './helpers/subject-trigger'
import { cleanupStudentActiveSessions, TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const SESSION_URL = /\/app\/quiz\/session\/[0-9a-f-]+$/

/** Starts the seeded MET practice exam. */
async function startPracticeExam(page: Page): Promise<void> {
  await page.goto('/app/quiz')
  await selectMode(page, 'Practice Exam')
  await subjectTrigger(page, 'Practice Exam').click()
  await page.locator('[data-testid="subject-option"]').filter({ hasText: '050' }).first().click()
  await page.getByRole('button', { name: 'Start Practice Exam' }).click()
  await page.waitForURL(SESSION_URL, { timeout: 15_000 })
  await expect(page.getByText(/^Question 1 of/)).toBeVisible({ timeout: 10_000 })
}

test.describe('The time of an exam ends without internet', () => {
  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async ({ page, context }) => {
    await context.setOffline(false)
    await clearQuizActiveSessionKeys(page)
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test('the exam is submitted without a press once the connection is back', async ({
    page,
    context,
  }) => {
    // Only the browser clock moves ahead: the server still accepts the submit.
    await page.clock.install()
    await startPracticeExam(page)
    const options = page.locator('button[data-testid^="option-"]')
    await options.first().click()
    await page.getByRole('button', { name: 'Confirm Answer' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'All answers saved' })).toBeVisible()
    expect(await readServerAnsweredCount()).toBe(1)

    await context.setOffline(true)
    await page.clock.fastForward('05:00:00')
    await expect(page.getByText('Time expired!')).toBeVisible({ timeout: 10_000 })
    // The countdown of the automatic submit renders between its steps.
    for (let second = 0; second < 12; second++) await page.clock.runFor(1_000)

    await expect(
      page
        .getByRole('alert')
        .filter({
          hasText:
            'No internet. The exam is submitted when the connection is back. Keep this page open.',
        })
        .first(),
    ).toBeVisible({ timeout: 10_000 })

    await context.setOffline(false)
    await page.waitForURL('**/app/quiz/report**', { timeout: 20_000 })
  })
})
