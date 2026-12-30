import { expect, type Page, test } from '@playwright/test'
import {
  clearQuizActiveSessionKeys,
  isServerActionPost,
  readServerAnsweredCount,
  startStudyQuiz,
  submitFirstOption,
} from './helpers/quiz-session'
import { SESSION_ID_URL } from './helpers/quiz-session-id'
import { cleanupStudentActiveSessions, TEST_EMAIL, TEST_PASSWORD } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const ATTEMPT_TIMEOUT_MS = 15_000
const STALL_ESCAPE_MS = 60_000
const AUTH_USER_URL = '**/auth/v1/user'

/** The answer call only: the claim and position calls carry no chosen option. */
function isAnswerPost(request: import('@playwright/test').Request): boolean {
  return (
    isServerActionPost(request) && (request.postData()?.includes('"selectedOptionId"') ?? false)
  )
}

/** Holds each answer call until `release()`; counts them. Claim and position calls go through. */
async function holdAnswerPosts(page: Page) {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const state = { posts: 0, release: () => release() }
  const handler = async (route: import('@playwright/test').Route) => {
    if (!isAnswerPost(route.request())) return route.fallback()
    state.posts += 1
    await gate
    return route.continue()
  }
  await page.route('**/app/quiz/session**', handler)
  return { state, stop: () => page.unroute('**/app/quiz/session**', handler) }
}

const offlineLine = (page: Page) => page.getByRole('alert').filter({ hasText: 'No internet.' })
const slowLine = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'Saving takes longer than usual.' })

test.describe('A quiz with a slow or failing server', () => {
  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async ({ page, context }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await context.setOffline(false)
    await clearQuizActiveSessionKeys(page)
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test('a slow save shows a line, sends the answer once and saves it', async ({ page }) => {
    await page.clock.install()
    await startStudyQuiz(page)
    const held = await holdAnswerPosts(page)

    await submitFirstOption(page)
    await expect.poll(() => held.state.posts).toBe(1)
    await page.clock.fastForward(ATTEMPT_TIMEOUT_MS + 1000)

    await expect(slowLine(page)).toContainText('1 answer is not saved yet.', { timeout: 10_000 })
    await expect(slowLine(page)).not.toContainText(/internet/i)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(await readServerAnsweredCount()).toBe(0)

    held.state.release()
    await expect(page.getByRole('status').filter({ hasText: 'All answers saved' })).toBeVisible({
      timeout: 15_000,
    })
    await expect.poll(readServerAnsweredCount, { timeout: 10_000 }).toBe(1)
    expect(held.state.posts).toBe(1)
    await held.stop()
  })

  test('a server error with the link up shows an inline error without the connection block, and a retry saves', async ({
    page,
  }) => {
    await startStudyQuiz(page)
    // Three faults: the check and both of its quiet resends.
    let faults = 0
    await page.route('**/app/quiz/session**', async (route) => {
      if (!isAnswerPost(route.request()) || faults >= 3) return route.fallback()
      faults += 1
      return route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' })
    })

    await submitFirstOption(page)
    await expect.poll(() => faults, { timeout: 15_000 }).toBe(3)
    await expect(page.getByRole('alert').filter({ hasText: 'Failed to check answer' })).toBeVisible(
      { timeout: 10_000 },
    )
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(await readServerAnsweredCount()).toBe(0)

    await submitFirstOption(page)
    await expect(page.getByRole('button', { name: 'Submit Answer' })).toHaveCount(0, {
      timeout: 10_000,
    })
    await expect.poll(readServerAnsweredCount, { timeout: 10_000 }).toBe(1)
    expect(faults).toBe(3)
  })

  test('an auth server outage during a server error is not treated as offline', async ({
    page,
  }) => {
    await startStudyQuiz(page)
    let authProbes = 0
    await page.route(AUTH_USER_URL, (route) => {
      authProbes += 1
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    })
    await page.route('**/app/quiz/session**', (route) => {
      if (!isAnswerPost(route.request())) return route.fallback()
      return route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' })
    })

    await submitFirstOption(page)
    await expect(page.getByRole('alert').filter({ hasText: 'Failed to check answer' })).toBeVisible(
      { timeout: 15_000 },
    )
    await expect(offlineLine(page)).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(authProbes).toBeGreaterThan(0)
    expect(await readServerAnsweredCount()).toBe(0)
  })
})

test.describe('A quiz: sign-in expiry, finishing and leaving', () => {
  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async ({ page, context }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await context.setOffline(false)
    await clearQuizActiveSessionKeys(page)
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test('an expired sign-in blocks the quiz, leaves without a prompt, and signing in again resumes the session', async ({
    page,
    context,
  }) => {
    const total = await startStudyQuiz(page)
    const sessionPath = new URL(page.url()).pathname
    // Question 1 is saved first, so the server holds an answer to resume from.
    await submitFirstOption(page)
    await expect.poll(readServerAnsweredCount, { timeout: 10_000 }).toBe(1)
    await page.getByRole('button', { name: 'Next ›' }).click()
    await expect(page.getByText(`Question 2 of ${total}`)).toBeVisible()
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type())
      void dialog.accept()
    })

    await context.clearCookies()
    await submitFirstOption(page)

    const overlay = page.getByRole('alertdialog')
    await expect(overlay.getByText('Your sign-in has expired')).toBeVisible({ timeout: 20_000 })
    await expect(
      overlay.getByText(
        'Sign in again to continue. Your answers that are not saved yet are sent after that.',
      ),
    ).toBeVisible()
    expect(await readServerAnsweredCount()).toBe(1)

    // Back stays guarded under the overlay: no navigation and no Finish dialog.
    const urlBefore = page.url()
    // Twice: a disarmed guard lets the second Back leave the session page.
    await page.goBack()
    await expect(overlay.getByText('Your sign-in has expired')).toBeVisible()
    await expect(page).toHaveURL(urlBefore)
    await page.goBack()
    await expect(overlay.getByText('Your sign-in has expired')).toBeVisible()
    await expect(page).toHaveURL(urlBefore)
    await expect(page.getByRole('dialog', { name: 'Finish Quiz' })).toHaveCount(0)

    await overlay.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(/\/\?next=/, { timeout: 15_000 })
    const next = new URL(page.url()).searchParams.get('next')
    expect(next).toBe(sessionPath)
    expect(page.url()).toContain(`next=${encodeURIComponent(sessionPath)}`)
    expect(dialogs).not.toContain('beforeunload')

    await page.getByLabel('Email address').fill(TEST_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(SESSION_ID_URL, { timeout: 20_000 })
    expect(new URL(page.url()).pathname).toBe(sessionPath)
    await expect(page.getByText(new RegExp(`Question \\d+ of ${total}`))).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.getByRole('heading', { name: 'Resume your quiz?' })).toHaveCount(0)
    // The answer to question 2 waited in this tab and is saved after the new sign-in.
    await expect.poll(readServerAnsweredCount, { timeout: 15_000 }).toBe(2)
  })

  test('finishing while an answer is still being saved counts that answer in the report', async ({
    page,
  }) => {
    const total = await startStudyQuiz(page)
    const held = await holdAnswerPosts(page)

    await submitFirstOption(page)
    await expect.poll(() => held.state.posts).toBe(1)
    await page.getByRole('button', { name: 'Finish Test' }).click()
    await expect(page.getByRole('dialog', { name: 'Finish quiz' })).toBeVisible()
    await page.getByRole('button', { name: 'Submit Quiz' }).click()
    await page.getByRole('button', { name: 'Submit anyway' }).click()

    // The finish waits behind the unsent save: still on the session page, one POST so far.
    await expect(page.getByRole('button', { name: 'Submitting...' }).first()).toBeVisible()
    expect(held.state.posts).toBe(1)
    await expect(page).toHaveURL(SESSION_ID_URL)

    held.state.release()
    await page.waitForURL('**/app/quiz/report**', { timeout: 20_000 })
    await expect(page.getByRole('heading', { name: 'Quiz Results' })).toBeVisible()
    // The held answer is in the report: one question in the breakdown, the rest skipped.
    await expect(page.getByText('1 question', { exact: true })).toBeVisible()
    await expect(
      page.getByText('Skipped', { exact: true }).first().locator('xpath=..'),
    ).toContainText(String(total - 1))
    await held.stop()
  })

  test('a stalled save stops a waiting Submit, offers a reload, and Submit works once the save lands', async ({
    page,
  }) => {
    await page.clock.install()
    await startStudyQuiz(page)
    const held = await holdAnswerPosts(page)

    await submitFirstOption(page)
    await expect.poll(() => held.state.posts).toBe(1)
    await page.getByRole('button', { name: 'Finish Test' }).click()
    await page.getByRole('button', { name: 'Submit Quiz' }).click()
    await page.getByRole('button', { name: 'Submit anyway' }).click()
    await page.clock.fastForward(ATTEMPT_TIMEOUT_MS + 1000)

    const dialog = page.getByRole('dialog', { name: 'Finish quiz' })
    // "Submit Quiz" is back after "Go back"; until then its place has "Submit anyway".
    for (const name of ['Submit anyway', 'Submit Quiz', 'Save for Later', 'Discard Quiz']) {
      if (name === 'Submit Quiz') await dialog.getByRole('button', { name: 'Go back' }).click()
      const button = dialog.getByRole('button', { name })
      await expect(button).toHaveAttribute('aria-disabled', 'true', { timeout: 10_000 })
      await expect(button).toHaveAccessibleDescription('Not available: saving is not finished.')
      await button.focus()
      await expect(button).toBeFocused()
    }
    await expect(page.getByRole('button', { name: 'Reload page' })).toHaveCount(0)

    await page.clock.fastForward(STALL_ESCAPE_MS + 1000)
    await expect(
      dialog.getByText('Answers that are not saved yet are sent again after the reload.'),
    ).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Reload page' })).toBeVisible()
    expect(held.state.posts).toBe(1)

    held.state.release()
    await expect.poll(readServerAnsweredCount, { timeout: 10_000 }).toBe(1)
    await expect(page).toHaveURL(SESSION_ID_URL)
    await dialog.getByRole('button', { name: 'Submit Quiz' }).click()
    await page.getByRole('button', { name: 'Submit anyway' }).click()
    await page.waitForURL('**/app/quiz/report**', { timeout: 20_000 })
    await expect(page.getByText('1 question', { exact: true })).toBeVisible()
    await held.stop()
  })

  test('a minute without internet brings no reload offer, and the answer is saved on return', async ({
    page,
    context,
  }) => {
    await page.clock.install()
    await startStudyQuiz(page)
    await context.setOffline(true)
    await submitFirstOption(page)

    await expect(offlineLine(page)).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('button', { name: 'Reload page' })).toHaveCount(0)

    await page.clock.fastForward(STALL_ESCAPE_MS + 1000)
    await expect(offlineLine(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reload page' })).toHaveCount(0)

    await context.setOffline(false)
    await page.clock.fastForward(15_000)
    await expect(offlineLine(page)).toHaveCount(0, { timeout: 20_000 })
    await expect.poll(readServerAnsweredCount, { timeout: 15_000 }).toBe(1)
  })

  test('leaving while an answer is unsent asks for confirmation and stays on the quiz when declined', async ({
    page,
    context,
  }) => {
    await startStudyQuiz(page)
    await context.setOffline(true)
    await submitFirstOption(page)
    await expect(offlineLine(page)).toBeVisible({ timeout: 10_000 })

    const dialogPromise = page.waitForEvent('dialog', { timeout: 10_000 })
    await page.close({ runBeforeUnload: true })
    const dialog = await dialogPromise
    expect(dialog.type()).toBe('beforeunload')
    await dialog.dismiss()

    expect(page.isClosed()).toBe(false)
    await expect(page).toHaveURL(SESSION_ID_URL)
  })
})
