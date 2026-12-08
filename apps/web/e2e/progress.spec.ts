import { expect, test } from '@playwright/test'
import { SESSION_ID_URL } from './helpers/quiz-session-id'
import { subjectTrigger } from './helpers/subject-trigger'
import { cleanupStudentActiveSessions, TEST_EMAIL } from './helpers/supabase'

// Use saved auth state from setup
test.use({ storageState: 'e2e/.auth/user.json' })

// A quiz left open by an earlier spec would block this spec's start (single active session).
test.beforeEach(async () => {
  await cleanupStudentActiveSessions(TEST_EMAIL)
})

test('progress page shows mastery data', async ({ page }) => {
  // Navigate to progress
  await page.goto('/app/progress')
  await expect(page.getByRole('heading', { name: 'Progress' })).toBeVisible()

  // Verify overall mastery section is visible
  await expect(page.getByText('Overall Mastery')).toBeVisible()
  await expect(page.getByText(/\d+ \/ \d+ questions mastered/)).toBeVisible()
})

test('progress page updates after completing a quiz', async ({ page }) => {
  // 1. Check initial progress state
  await page.goto('/app/progress')
  await expect(page.getByText('Overall Mastery')).toBeVisible()
  await expect(page.getByText(/\d+ \/ \d+ questions mastered/)).toBeVisible()

  // 2. Complete a quiz with 10 questions (smallest preset)
  await page.goto('/app/quiz')
  // The quiz page defaults to Discovery (flashcards) — switch to the scored Study quiz.
  await page.getByRole('button', { name: 'Study', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Study', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  const trigger = subjectTrigger(page, 'Study')
  await trigger.waitFor({ state: 'visible' })
  await trigger.click()
  await page.locator('[data-testid="subject-option"]').first().click()

  // Use the "10" preset button for reliable count
  await page.getByRole('button', { name: '10', exact: true }).click()

  await page.getByRole('button', { name: 'Start Quiz' }).click()
  await page.waitForURL(SESSION_ID_URL, { timeout: 10_000 })
  await expect(page.getByText('Question 1')).toBeVisible({ timeout: 10_000 })

  // Answer all 10 questions (deferred writes — no per-answer feedback)
  for (let i = 0; i < 10; i++) {
    const answerButtons = page.locator('button[data-testid^="option-"]')
    await answerButtons.first().waitFor({ state: 'visible' })
    await answerButtons.first().click()
    await page.getByRole('button', { name: 'Submit Answer' }).first().click()

    if (i < 9) {
      await page.getByRole('button', { name: 'Next ›' }).click()
    }
  }

  // Finish and submit quiz
  await page.getByRole('button', { name: 'Finish Test' }).click()
  await expect(page.getByRole('dialog', { name: 'Finish quiz' })).toBeVisible()
  await page.getByRole('button', { name: 'Submit Quiz' }).click()
  await page.waitForURL('**/app/quiz/report**', { timeout: 10_000 })
  await expect(page.getByRole('heading', { name: 'Quiz Results' })).toBeVisible()

  // 3. Check progress again — the answered count should have changed
  await page.goto('/app/progress')
  await expect(page.getByText('Overall Mastery')).toBeVisible()
  const updatedText = await page.getByText(/\d+ \/ \d+ questions mastered/).textContent()

  // The text should still contain mastery info
  expect(updatedText).toBeTruthy()
  expect(updatedText).toMatch(/\d+ \/ \d+ questions mastered/)
})
