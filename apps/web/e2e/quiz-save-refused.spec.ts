import { expect, type Page, test } from '@playwright/test'
import {
  clearQuizActiveSessionKeys,
  isServerActionPost,
  readServerAnsweredCount,
} from './helpers/quiz-session'
import { sessionIdFromUrl } from './helpers/quiz-session-id'
import { selectMode, subjectTrigger } from './helpers/subject-trigger'
import { cleanupStudentActiveSessions, getAdminClient, TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

// A save is sent again for about one minute, then the answer is refused.
const FAULT_MINUTE_MS = 90_000

const SESSION_URL = /\/app\/quiz\/session\/[0-9a-f-]+$/

/** Starts the seeded MET practice exam, where each confirmed answer is saved in the background. */
async function startPracticeExam(page: Page): Promise<void> {
  await page.goto('/app/quiz')
  const resumeBanner = page.getByText('Practice Exam in progress')
  if (
    await resumeBanner.waitFor({ state: 'visible', timeout: 2_000 }).then(
      () => true,
      () => false,
    )
  ) {
    throw new Error('a practice exam is already in progress: cleanup did not run')
  }
  await selectMode(page, 'Practice Exam')
  await subjectTrigger(page, 'Practice Exam').click()
  await page.locator('[data-testid="subject-option"]').filter({ hasText: '050' }).first().click()
  await page.getByRole('button', { name: 'Start Practice Exam' }).click()
  await page.waitForURL(SESSION_URL, { timeout: 15_000 })
  await expect(page.getByText('Question 1 of')).toBeVisible({ timeout: 10_000 })
}

/** Waits until a page other than `before` has claimed the session. Returns the id of its device. */
async function waitForClaim(sessionId: string, before: string | null = null): Promise<string> {
  let device: string | null = null
  await expect(async () => {
    const { data, error } = await getAdminClient()
      .from('quiz_sessions')
      .select('active_device_id')
      .eq('id', sessionId)
      .single()
    if (error) throw new Error(`waitForClaim: ${error.message}`)
    device = data.active_device_id
    expect(device).not.toBe(before)
  }).toPass({ timeout: 15_000 })
  return String(device)
}

/** The seeded exam lasts 60 s, shorter than the fault minute: gives the running attempt 30 minutes. */
async function giveMoreTime(page: Page): Promise<void> {
  const id = sessionIdFromUrl(page.url())
  // A claim of the first page that lands after the reload locks the new page out.
  const firstPage = await waitForClaim(id)
  const { data, error } = await getAdminClient()
    .from('quiz_sessions')
    .update({ time_limit_seconds: 1_800 })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(`giveMoreTime: ${error.message}`)
  if (!data?.length) throw new Error(`giveMoreTime: no session ${id}`)
  await page.reload()
  await expect(page.getByText('Question 1 of')).toBeVisible({ timeout: 10_000 })
  await waitForClaim(id, firstPage)
}

async function confirmFirstOption(page: Page): Promise<void> {
  const options = page.locator('button[data-testid^="option-"]')
  await options.first().waitFor({ state: 'visible' })
  await options.first().click()
  await page.getByRole('button', { name: 'Confirm Answer' }).click()
}

/** Fails every Server Action (the answer save) with a 500 until `heal()`. */
async function failAnswerSaves(page: Page) {
  const state = { failing: true, failedPosts: 0 }
  await page.route('**/app/quiz/session**', async (route) => {
    if (!isServerActionPost(route.request())) return route.fallback()
    if (!state.failing) return route.fallback()
    state.failedPosts += 1
    return route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' })
  })
  return { state, heal: () => (state.failing = false) }
}

const slowLine = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'Saving takes longer than usual.' })

test.describe('Quiz answer save while the server has a fault', () => {
  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async ({ page, context }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await context.setOffline(false)
    await clearQuizActiveSessionKeys(page)
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test('the exam goes on without a dialog and the answer is saved after the fault', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await startPracticeExam(page)
    const failing = await failAnswerSaves(page)

    await confirmFirstOption(page)
    await expect
      .poll(() => failing.state.failedPosts, { timeout: 20_000 })
      .toBeGreaterThanOrEqual(3)
    await expect(slowLine(page)).toContainText('1 answer is not saved yet.')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'Next ›' }).click()
    await expect(page.getByText('Question 2 of')).toBeVisible()

    failing.heal()
    await expect(page.getByRole('status').filter({ hasText: 'All answers saved' })).toBeVisible({
      timeout: 20_000,
    })
    await expect.poll(readServerAnsweredCount, { timeout: 10_000 }).toBe(1)
    await expect(page).toHaveURL(SESSION_URL)
  })

  test('a long fault names the question and an answer given again is saved', async ({ page }) => {
    test.setTimeout(180_000)
    await startPracticeExam(page)
    await giveMoreTime(page)
    const failing = await failAnswerSaves(page)

    await confirmFirstOption(page)
    await expect(
      page.getByRole('alert').filter({ hasText: 'Question 1 was not saved. Open it to see why.' }),
    ).toBeVisible({ timeout: FAULT_MINUTE_MS })
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByText('This answer was not saved. Answer again.')).toBeVisible()
    expect(await readServerAnsweredCount()).toBe(0)

    failing.heal()
    await confirmFirstOption(page)
    await expect.poll(readServerAnsweredCount, { timeout: 15_000 }).toBe(1)
    await expect(page.getByText('This answer was not saved. Answer again.')).toHaveCount(0)
  })
})
