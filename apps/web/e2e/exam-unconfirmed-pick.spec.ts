/**
 * E2E — #2164: a pick that was never confirmed is marked, stops the student's own Submit and
 * shows an inline warning on its question. Practice Exam, MET subject (seed-e2e).
 */

import { expect, type Page, test } from '@playwright/test'
import { findAuthUserByEmail } from './helpers/auth-users'
import { readServerAnsweredCount } from './helpers/quiz-session'
import { SESSION_ID_URL } from './helpers/quiz-session-id'
import { selectMode, subjectTrigger } from './helpers/subject-trigger'
import { getAdminClient, TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const MARK = 'pick not confirmed'
const NOTICE_CHANGED =
  'You did not confirm your new choice. Your saved answer counts until you confirm. Choose Change Answer to pick again.'
const NOTICE_FIRST =
  'You picked an answer but did not confirm it. This question counts as unanswered.'

async function startMETExam(page: Page): Promise<void> {
  await page.goto('/app/quiz')
  await expect(page.getByRole('heading', { name: 'Quiz' })).toBeVisible()
  await selectMode(page, 'Practice Exam')
  const trigger = subjectTrigger(page, 'Practice Exam')
  await trigger.waitFor({ state: 'visible', timeout: 5_000 })
  await trigger.click()
  await page.locator('[data-testid="subject-option"]').filter({ hasText: '050' }).first().click()
  await expect(page.getByText('Practice Exam Parameters')).toBeVisible({ timeout: 5_000 })
  await page.getByRole('button', { name: 'Start Practice Exam' }).click()
  await page.waitForURL(SESSION_ID_URL, { timeout: 15_000 })
  await expect(page.getByText(/Question 1 of/)).toBeVisible({ timeout: 10_000 })
}

/** Options shuffle: return the data-testid of the option at `position`, never assume which one. */
async function optionTestId(page: Page, position: number): Promise<string> {
  const id = await page
    .locator('button[data-testid^="option-"]')
    .nth(position)
    .getAttribute('data-testid')
  if (!id) throw new Error('option without a data-testid')
  return id
}

const gridSquare = (page: Page, index: number) => page.getByTestId(`grid-btn-${index}`).first()

test.describe('exam — unconfirmed pick', () => {
  test.setTimeout(120_000)

  test.afterEach(async () => {
    const admin = getAdminClient()
    const userId = (await findAuthUserByEmail(admin, TEST_EMAIL))?.id
    if (!userId) throw new Error('afterEach: test user not found')
    const { error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('student_id', userId)
      .eq('mode', 'mock_exam')
      .is('ended_at', null)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`afterEach soft-delete mock_exam sessions: ${error.message}`)
  })

  test('marks, stops the submit, warns inline and clears the marks', async ({ page }) => {
    await startMETExam(page)

    // Q1: confirm, then open Change Answer and pick another option without confirming.
    const savedId = await optionTestId(page, 0)
    await page.getByTestId(savedId).click()
    await page.getByRole('button', { name: 'Confirm Answer' }).click()
    await expect(page.getByText('Answer saved')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Change Answer' }).click()
    const otherId = await optionTestId(page, 1)
    const newId = otherId === savedId ? await optionTestId(page, 0) : otherId
    await page.getByTestId(newId).click()

    // Q2: pick, never confirm.
    await gridSquare(page, 1).click()
    await expect(page.getByText(/Question 2 of/)).toBeVisible()
    await page.getByTestId(await optionTestId(page, 0)).click()
    await expect(gridSquare(page, 0)).toHaveAttribute('aria-label', new RegExp(MARK))
    await expect(gridSquare(page, 1)).toHaveAttribute('aria-label', new RegExp(MARK))
    await expect.poll(readServerAnsweredCount, { timeout: 10_000 }).toBe(1)

    // Submit stops and lists both numbers.
    const sessionUrl = page.url()
    await page
      .getByRole('button', { name: /^Finish/ })
      .first()
      .click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /^Submit/ }).click()
    await expect(dialog.getByRole('alert')).toContainText(
      'Questions 1 and 2 have picks you did not confirm.',
    )
    await expect(page).toHaveURL(sessionUrl)

    // Go back closes the dialog; Q1 shows notice (a), Q2 restores its pick and shows notice (b).
    await dialog.getByRole('button', { name: 'Go back' }).click()
    await expect(dialog).toBeHidden()
    await gridSquare(page, 0).click()
    await expect(page.getByTestId('unconfirmed-notice')).toHaveText(NOTICE_CHANGED)
    await gridSquare(page, 1).click()
    await expect(page.getByTestId('unconfirmed-notice')).toHaveText(NOTICE_FIRST)
    await expect(page.locator('button[data-testid^="option-"][data-selected="true"]')).toHaveCount(
      1,
    )

    // Confirming Q2 clears its mark; Keep on Q1 clears its mark.
    await page.getByRole('button', { name: 'Confirm Answer' }).click()
    await expect(gridSquare(page, 1)).not.toHaveAttribute('aria-label', new RegExp(MARK))
    await gridSquare(page, 0).click()
    // Leaving the question closed its change: reopen it, then keep the saved answer.
    await page.getByRole('button', { name: 'Change Answer' }).click()
    await page.getByRole('button', { name: 'Keep saved answer' }).click()
    await expect(gridSquare(page, 0)).not.toHaveAttribute('aria-label', new RegExp(MARK))
  })

  test('a reload drops the unconfirmed mark and keeps the saved answer', async ({ page }) => {
    await startMETExam(page)
    const savedId = await optionTestId(page, 0)
    await page.getByTestId(savedId).click()
    await page.getByRole('button', { name: 'Confirm Answer' }).click()
    await expect(page.getByText('Answer saved')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Change Answer' }).click()
    const otherId = await optionTestId(page, 1)
    await page.getByTestId(otherId === savedId ? await optionTestId(page, 0) : otherId).click()
    await expect(gridSquare(page, 0)).toHaveAttribute('aria-label', new RegExp(MARK))

    await page.reload()
    await expect(page.getByText(/Question 1 of/)).toBeVisible({ timeout: 15_000 })
    await expect(gridSquare(page, 0)).not.toHaveAttribute('aria-label', new RegExp(MARK))
    await expect(page.getByTestId(savedId)).toHaveAttribute('data-selected', 'true')
  })
})
