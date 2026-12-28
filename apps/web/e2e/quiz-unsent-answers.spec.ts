/**
 * Answers that are not sent yet survive a new page (#2220): an expired sign-in in a Practice Exam,
 * and a reload in Study.
 *
 * Seed: the MET exam config (60 s, 10 questions), as for exam-recovery.spec.ts.
 * Auth: the shared student session saved by auth.setup.ts.
 */
import { expect, type Page, type Route, test } from '@playwright/test'
import {
  clearQuizActiveSessionKeys,
  isServerActionPost,
  readServerAnsweredCount,
  startStudyQuiz,
  submitFirstOption,
} from './helpers/quiz-session'
import { SESSION_ID_URL } from './helpers/quiz-session-id'
import { selectMode, subjectTrigger } from './helpers/subject-trigger'
import { cleanupStudentActiveSessions, TEST_EMAIL, TEST_PASSWORD } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

/** Holds each answer call; `drop()` fails the held ones. Claim and position calls go through. */
async function holdAnswerPosts(page: Page) {
  let drop: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    drop = resolve
  })
  const state = { posts: 0, drop: () => drop() }
  const handler = async (route: Route) => {
    const request = route.request()
    if (!isServerActionPost(request) || !request.postData()?.includes('"selectedOptionId"')) {
      return route.fallback()
    }
    state.posts += 1
    await gate
    // The page that sent the call may be gone by now.
    return route.abort().catch(() => {})
  }
  await page.route('**/app/quiz/session**', handler)
  return { state, stop: () => page.unroute('**/app/quiz/session**', handler) }
}

async function startPracticeExam(page: Page): Promise<void> {
  await page.goto('/app/quiz')
  await selectMode(page, 'Practice Exam')
  const trigger = subjectTrigger(page, 'Practice Exam')
  await trigger.waitFor({ state: 'visible' })
  await trigger.click()
  await page.locator('[data-testid="subject-option"]').filter({ hasText: '050' }).first().click()
  await page.getByRole('button', { name: 'Start Practice Exam' }).click()
  await page.waitForURL(SESSION_ID_URL, { timeout: 15_000 })
  await expect(page.getByText(/Question 1 of/)).toBeVisible({ timeout: 10_000 })
}

test.describe('answers that are not sent yet', () => {
  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await clearQuizActiveSessionKeys(page)
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test('four exam answers that wait at an expired sign-in are saved and shown after the new sign-in', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    await startPracticeExam(page)
    const sessionPath = new URL(page.url()).pathname
    const held = await holdAnswerPosts(page)
    for (let n = 1; n <= 4; n++) {
      await expect(page.getByText(`Question ${n} of`)).toBeVisible()
      const option = page.locator('button[data-testid^="option-"]').first()
      await option.click()
      await page.getByRole('button', { name: 'Confirm Answer' }).click()
      await expect(option).toBeDisabled()
      await page.getByRole('button', { name: 'Next ›' }).click()
    }
    expect(await readServerAnsweredCount()).toBe(0)

    await context.clearCookies()
    held.state.drop()
    const overlay = page.getByRole('alertdialog')
    await expect(overlay.getByText('Your sign-in has expired')).toBeVisible({ timeout: 20_000 })
    await held.stop()
    await overlay.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(/\/\?next=/, { timeout: 15_000 })
    // React clears a value that is typed before hydration.
    await expect(async () => {
      if (new URL(page.url()).pathname === '/') {
        await page.getByLabel('Email address').fill(TEST_EMAIL, { timeout: 2_000 })
        await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD, { timeout: 2_000 })
        await page.getByRole('button', { name: 'Sign in' }).click({ timeout: 2_000 })
      }
      await page.waitForURL(SESSION_ID_URL, { timeout: 10_000 })
    }).toPass({ timeout: 45_000 })

    expect(new URL(page.url()).pathname).toBe(sessionPath)
    await expect.poll(readServerAnsweredCount, { timeout: 15_000 }).toBe(4)
    await page.reload()
    await expect(page.getByText(/Question \d+ of/)).toBeVisible({ timeout: 15_000 })
    for (let n = 1; n <= 4; n++) {
      await page
        .getByRole('button', { name: `Question ${n}`, exact: true })
        .filter({ visible: true })
        .click()
      await expect(page.locator('button[data-testid^="option-"]').first()).toBeDisabled()
    }
  })

  test('study answers that wait at a reload are sent and show their feedback', async ({ page }) => {
    const total = await startStudyQuiz(page)
    const held = await holdAnswerPosts(page)
    await submitFirstOption(page)
    await page.getByRole('button', { name: 'Next ›' }).click()
    await expect(page.getByText(`Question 2 of ${total}`)).toBeVisible()
    await submitFirstOption(page)
    await expect.poll(() => held.state.posts).toBeGreaterThan(0)
    expect(await readServerAnsweredCount()).toBe(0)

    await held.stop()
    page.on('dialog', (dialog) => void dialog.accept())
    await page.reload()

    await expect.poll(readServerAnsweredCount, { timeout: 15_000 }).toBe(2)
    await expect(page.getByText(/Question \d+ of/)).toBeVisible()
    await expect(page.locator('button[data-answer-option][data-result]').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Submit Answer' })).toHaveCount(0)
    held.state.drop()
  })
})
