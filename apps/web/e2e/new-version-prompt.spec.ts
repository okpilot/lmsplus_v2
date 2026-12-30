import { expect, type Page, test } from '@playwright/test'
import { startStudyQuiz, submitFirstOption } from './helpers/quiz-session'
import { resetStudentQuizSessions, SESSION_ID_URL } from './helpers/quiz-session-id'
import { selectMode, subjectTrigger } from './helpers/subject-trigger'
import { TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const DIALOG_TITLE = 'A new version is available'
const BANNER_TEXT = 'A new version is available.'

async function mockVersion(page: Page, current: { value: string }) {
  await page.route('**/api/version', (route) =>
    route.fulfill({
      json: { version: current.value, now: Date.now() },
      headers: { 'Cache-Control': 'no-store' },
    }),
  )
}

async function pollNow(page: Page) {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}

async function pollAndSettle(page: Page) {
  const polled = page.waitForResponse((r) => r.url().includes('/api/version'))
  await pollNow(page)
  await polled
  // biome-ignore lint/suspicious/noPlaywrightWaitForTimeout: place from before R-TEST-06, it proves that nothing happens (#2282)
  await page.waitForTimeout(300)
}

// A live quiz shows no prompt. The clock of the server reads the same address, so requests
// are still made: what must not happen is a dialog or a banner.
async function quizShowsNoPrompt(page: Page) {
  await pollNow(page)
  // biome-ignore lint/suspicious/noPlaywrightWaitForTimeout: place from before R-TEST-06, it proves that nothing happens (#2282)
  await page.waitForTimeout(500)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: BANNER_TEXT })).toHaveCount(0)
}

test.describe('New version prompt', () => {
  test('shows no prompt while the deployment id is unchanged', async ({ page }) => {
    const current = { value: 'dpl_a' }
    await mockVersion(page, current)
    const baseline = page.waitForResponse('**/api/version')
    await page.goto('/app/dashboard')
    await baseline
    await pollAndSettle(page)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  test('offers a reload when a newer deployment appears and reloads on the same page', async ({
    page,
  }) => {
    const current = { value: 'dpl_a' }
    await mockVersion(page, current)
    const baseline = page.waitForResponse('**/api/version')
    await page.goto('/app/dashboard')
    await baseline

    current.value = 'dpl_b'
    await expect(async () => {
      await pollNow(page)
      await expect(page.getByRole('alertdialog')).toBeVisible({ timeout: 500 })
    }).toPass()

    const reloaded = page.waitForEvent('load')
    await page.getByRole('button', { name: 'Reload now' }).click()
    await reloaded
    await expect(page).toHaveURL(/\/app\/dashboard/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  test('takes the new deployment as the baseline after a reload', async ({ page }) => {
    const current = { value: 'dpl_a' }
    await mockVersion(page, current)
    const baseline = page.waitForResponse('**/api/version')
    await page.goto('/app/dashboard')
    await baseline

    current.value = 'dpl_b'
    await expect(async () => {
      await pollNow(page)
      await expect(page.getByRole('alertdialog')).toBeVisible({ timeout: 500 })
    }).toPass()

    const rebaselined = page.waitForResponse('**/api/version')
    await page.reload()
    await rebaselined
    await expect(page).toHaveURL(/\/app\/dashboard/)
    await pollAndSettle(page)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  test('keeps a reload banner after Later, across navigation, until reloaded', async ({ page }) => {
    const current = { value: 'dpl_a' }
    await mockVersion(page, current)
    const baseline = page.waitForResponse('**/api/version')
    await page.goto('/app/dashboard')
    await baseline

    current.value = 'dpl_b'
    await expect(async () => {
      await pollNow(page)
      await expect(page.getByRole('alertdialog')).toBeVisible({ timeout: 500 })
    }).toPass()
    await expect(page.getByText(DIALOG_TITLE)).toBeVisible()

    await page.getByRole('button', { name: 'Later' }).click()
    const banner = page.getByRole('status').filter({ hasText: BANNER_TEXT })
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(banner).toBeVisible()

    await page.locator('a[href="/app/quiz"]:visible').first().click()
    await expect(page).toHaveURL(/\/app\/quiz$/)
    await expect(banner).toBeVisible()

    await banner.getByRole('button', { name: 'Reload', exact: true }).click()
    await expect(page).toHaveURL(/\/app\/quiz/)
    await expect(banner).toHaveCount(0)
  })

  test('keeps the prompt hidden when the version endpoint fails', async ({ page }) => {
    await page.route('**/api/version', (route) => route.fulfill({ status: 500, body: 'x' }))
    const baseline = page.waitForResponse('**/api/version')
    await page.goto('/app/dashboard')
    await baseline
    await pollAndSettle(page)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })
})

async function openDialog(page: Page, current: { value: string }) {
  await mockVersion(page, current)
  const baseline = page.waitForResponse('**/api/version')
  await page.goto('/app/dashboard')
  await baseline
  current.value = 'dpl_b'
  await expect(async () => {
    await pollNow(page)
    await expect(page.getByRole('alertdialog')).toBeVisible({ timeout: 500 })
  }).toPass()
}

// Same steps as startStudyQuiz minus its page.goto, which would clear the pending prompt.
async function startStudyQuizClientSide(page: Page) {
  await page.locator('a[href="/app/quiz"]:visible').first().click()
  await expect(page.getByRole('heading', { name: 'Quiz' })).toBeVisible()
  await selectMode(page, 'Study')
  const trigger = subjectTrigger(page, 'Study')
  await trigger.waitFor({ state: 'visible' })
  await trigger.click()
  await page.locator('[data-testid="subject-option"]').first().click()
  await page.getByRole('button', { name: 'All' }).click()
  await page.getByRole('button', { name: 'Start Quiz' }).click()
  await page.waitForURL(SESSION_ID_URL, { timeout: 10_000 })
}

async function finishQuiz(page: Page) {
  await submitFirstOption(page)
  await page.getByRole('button', { name: 'Finish Test' }).click()
  await expect(page.getByRole('dialog', { name: 'Finish quiz' })).toBeVisible()
  await page.getByRole('button', { name: 'Submit Quiz' }).click()
  await page.getByRole('button', { name: 'Submit anyway' }).click()
  await page.waitForURL('**/app/quiz/report**', { timeout: 10_000 })
}

test.describe('New version prompt during a live quiz', () => {
  test.afterEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })

  test('hides the reload banner during a quiz and restores it after the quiz ends', async ({
    page,
  }) => {
    await openDialog(page, { value: 'dpl_a' })
    await page.getByRole('button', { name: 'Later' }).click()
    const banner = page.getByRole('status').filter({ hasText: BANNER_TEXT })
    await expect(banner).toBeVisible()

    await startStudyQuizClientSide(page)
    await expect(page).toHaveURL(SESSION_ID_URL)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(banner).toHaveCount(0)

    await finishQuiz(page)
    await expect(banner).toBeVisible()
  })

  test('stays silent through a reload during a quiz', async ({ page }) => {
    const current = { value: 'dpl_a' }
    await mockVersion(page, current)
    const baseline = page.waitForResponse('**/api/version')
    await startStudyQuiz(page)
    await baseline
    current.value = 'dpl_b'
    await quizShowsNoPrompt(page)

    const rebaselined = page.waitForResponse('**/api/version')
    await page.reload()
    await rebaselined
    await expect(page).toHaveURL(SESSION_ID_URL)
    // A newer version again: a check that runs after the reload would now show the prompt.
    current.value = 'dpl_c'
    await quizShowsNoPrompt(page)
  })
})
