import { expect, type Page, test } from '@playwright/test'
import {
  clearQuizActiveSessionKeys,
  readServerAnsweredCount,
  startStudyQuiz,
  submitFirstOption,
} from './helpers/quiz-session'
import { selectMode, subjectTrigger } from './helpers/subject-trigger'
import { cleanupStudentActiveSessions, TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const SESSION_URL = /\/app\/quiz\/session\/[0-9a-f-]+$/

/** Starts the seeded MET practice exam, where each confirmed answer is saved in the background. */
async function startPracticeExam(page: Page): Promise<void> {
  await page.goto('/app/quiz')
  await selectMode(page, 'Practice Exam')
  await subjectTrigger(page, 'Practice Exam').click()
  await page.locator('[data-testid="subject-option"]').filter({ hasText: '050' }).first().click()
  await page.getByRole('button', { name: 'Start Practice Exam' }).click()
  await page.waitForURL(SESSION_URL, { timeout: 15_000 })
  await expect(page.getByText(/^Question 1 of/)).toBeVisible({ timeout: 10_000 })
}

async function confirmFirstOption(page: Page): Promise<void> {
  const options = page.locator('button[data-testid^="option-"]')
  await options.first().waitFor({ state: 'visible' })
  await options.first().click()
  await page.getByRole('button', { name: 'Confirm Answer' }).click()
}

const problemLine = (page: Page) => page.getByRole('alert').filter({ hasText: 'No internet.' })
const savedLine = (page: Page) => page.getByRole('status').filter({ hasText: 'All answers saved' })

test.describe('A quiz goes on without internet', () => {
  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async ({ page, context }) => {
    await context.setOffline(false)
    await clearQuizActiveSessionKeys(page)
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test('an exam goes on offline and all three answers are saved once the connection returns', async ({
    page,
    context,
  }) => {
    await startPracticeExam(page)
    await context.setOffline(true)

    await confirmFirstOption(page)
    await expect(problemLine(page)).toBeVisible()
    await page.getByRole('button', { name: 'Next ›' }).click()
    await confirmFirstOption(page)
    await expect(problemLine(page)).toHaveText(
      'No internet. You can continue. 2 answers are not saved yet. They count only if the connection is back before the time ends. Keep this page open.',
    )
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'Next ›' }).click()
    await confirmFirstOption(page)
    await expect(problemLine(page)).toContainText('3 answers are not saved yet.')
    expect(await readServerAnsweredCount()).toBe(0)

    await context.setOffline(false)
    await expect(savedLine(page)).toBeVisible({ timeout: 20_000 })
    await expect.poll(readServerAnsweredCount, { timeout: 10_000 }).toBe(3)

    await page.reload()
    await expect(page.getByText(/^Question \d+ of/)).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: /^Finish (Test|Practice Exam)$/ }).click()
    await expect(page.getByRole('dialog')).toContainText(/You have answered 3 of \d+ questions/)
  })

  test('a study student moves on while a check waits and each question gets its feedback', async ({
    page,
    context,
  }) => {
    const total = await startStudyQuiz(page)
    await context.setOffline(true)

    await submitFirstOption(page)
    await expect(page.getByRole('button', { name: 'Next ›' })).toBeEnabled()
    await page.getByRole('button', { name: 'Next ›' }).click()
    await expect(page.getByText(`Question 2 of ${total}`)).toBeVisible()
    await submitFirstOption(page)

    await context.setOffline(false)
    await expect.poll(readServerAnsweredCount, { timeout: 20_000 }).toBe(2)
    await expect(page.getByRole('button', { name: 'Submit Answer' })).toHaveCount(0)
    await page.getByRole('button', { name: '‹ Previous' }).click()
    await expect(page.getByText(`Question 1 of ${total}`)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Submit Answer' })).toHaveCount(0)
  })
})
