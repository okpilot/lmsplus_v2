/**
 * E2E — #1397: during a live internal exam the whole app is blocked for the student by one screen
 * with a button back to the exam. Staff and an ended exam are not blocked.
 */

import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import {
  resetStudentQuizSessions,
  SESSION_ID_URL,
  sessionIdFromUrl,
} from './helpers/quiz-session-id'
import { issueSittingCodeFor } from './helpers/sitting-code'
import { selectMode, subjectTrigger } from './helpers/subject-trigger'
import {
  cleanupInternalExamStudentActiveSessions,
  ensureLoginTestUser,
  getAdminClient,
  INTERNAL_EXAM_STUDENT_EMAIL,
  LOGIN_TEST_EMAIL,
  LOGIN_TEST_PASSWORD,
} from './helpers/supabase'
import { getEgmontOrgId } from './redteam/helpers/seed-core'
import { cleanupVfrRtPool, seedVfrRtPool, type VfrRtPool } from './redteam/helpers/seed-vfr-rt-pool'

test.use({ storageState: 'e2e/.auth/admin.json' })

async function resetAll(): Promise<void> {
  await ensureLoginTestUser()
  await cleanupInternalExamStudentActiveSessions(await signInAsAdmin())
  await resetStudentQuizSessions(INTERNAL_EXAM_STUDENT_EMAIL)
  await resetStudentQuizSessions(LOGIN_TEST_EMAIL)
  await cleanupE2eExamSittings()
}

async function startLiveExam(
  page: Page,
  studentEmail = INTERNAL_EXAM_STUDENT_EMAIL,
): Promise<string> {
  const { code } = await issueSittingCodeFor({
    studentEmail,
    subjectFragment: 'Meteorology',
  })
  await page.goto('/app/internal-exam')
  await page.getByTestId('start-button').first().click()
  await page.getByTestId('code-input').fill(code)
  await page.getByRole('checkbox', { name: /I have read and accept these conditions\./i }).click()
  await page.getByRole('button', { name: 'Start exam' }).click()
  await page.waitForURL(SESSION_ID_URL, { timeout: 15_000 })
  return sessionIdFromUrl(page.url())
}

const STUDENT_STATE = 'e2e/.auth/internal-exam-student.json'
const EXAM_RUNNING = /\/app\/exam-running$/

async function studentContext(browser: Browser | null): Promise<BrowserContext> {
  if (!browser) throw new Error('browser is null')
  return browser.newContext({ storageState: STUDENT_STATE })
}

async function finishExamInBrowser(page: Page): Promise<void> {
  await page.locator('button[data-testid^="option-"]').first().click()
  await page.getByRole('button', { name: 'Confirm Answer' }).click()
  await page.getByRole('button', { name: 'Finish Internal Exam' }).click()
  await page.getByRole('button', { name: 'Submit Internal Exam' }).click()
  await page.getByRole('button', { name: 'Submit anyway' }).click()
  await page.waitForURL(/\/app\/internal-exam\/report\?session=/, { timeout: 30_000 })
}

test.describe('exam block screen', () => {
  test.setTimeout(120_000)
  test.beforeEach(resetAll)
  test.afterEach(resetAll)

  test('sends a student with a live exam from any app page to the exam-running screen and back to the exam', async ({
    browser,
  }) => {
    const context: BrowserContext = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
      viewport: { width: 390, height: 844 },
    })
    try {
      const page = await context.newPage()
      const sessionId = await startLiveExam(page)

      await page.goto('/app/dashboard')
      await expect(page).toHaveURL(/\/app\/exam-running$/)
      await expect(page.getByText('You have an exam running.')).toBeVisible()
      await expect(
        page.getByText('If the exam does not open, contact your invigilator.'),
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
      await expect(page.getByRole('navigation')).toHaveCount(0)

      await page.goto('/')
      await expect(page).toHaveURL(/\/app\/exam-running$/)

      await page.getByRole('link', { name: 'Return to exam' }).click()
      await expect(page).toHaveURL(new RegExp(`/app/quiz/session/${sessionId}$`))
    } finally {
      await context.close()
    }
  })

  test('lets a student reach the dashboard once the exam has ended', async ({ browser }) => {
    const context = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    try {
      const page = await context.newPage()
      await startLiveExam(page)
      await resetStudentQuizSessions(INTERNAL_EXAM_STUDENT_EMAIL)

      await page.goto('/app/exam-running')
      await expect(page).toHaveURL(/\/app\/dashboard$/)
    } finally {
      await context.close()
    }
  })

  test('does not block a staff member while a student exam is live', async ({ browser, page }) => {
    const context = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    try {
      await startLiveExam(await context.newPage())

      // The page starts this redirect after it is loaded. It cancels a `goto` that is still open.
      await page.goto('/app/admin')
      await expect(page).toHaveURL(/\/app\/admin\/dashboard$/)
      await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
      await page.goto('/app/dashboard')
      await expect(page).toHaveURL(/\/app\/dashboard$/)
      await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
    } finally {
      await context.close()
    }
  })

  test('moves a page opened before the exam to the exam-running screen on client navigation', async ({
    browser,
  }) => {
    const context = await studentContext(browser)
    try {
      const before = await context.newPage()
      await before.goto('/app/dashboard')
      await expect(before.getByRole('heading', { name: 'Dashboard' })).toBeVisible()

      await startLiveExam(await context.newPage())

      await before.getByRole('link', { name: 'Reports' }).first().click()
      await expect(before).toHaveURL(EXAM_RUNNING)
      await expect(before.getByText('You have an exam running.')).toBeVisible()
    } finally {
      await context.close()
    }
  })

  test('keeps Back on the exam and opens the finish dialog, with no loop', async ({ browser }) => {
    const context = await studentContext(browser)
    try {
      const page = await context.newPage()
      const sessionId = await startLiveExam(page)
      const examUrl = new RegExp(`/app/quiz/session/${sessionId}$`)

      await page.goto('/app/dashboard')
      await expect(page).toHaveURL(EXAM_RUNNING)
      await page.getByRole('link', { name: 'Return to exam' }).click()
      await expect(page).toHaveURL(examUrl)
      await expect(page.getByText(/Question \d/)).toBeVisible()

      await page.goBack()

      await expect(page).toHaveURL(examUrl)
      await expect(page.getByRole('dialog')).toBeVisible()
    } finally {
      await context.close()
    }
  })

  test('lets the first device return to the exam after a second device takes it over', async ({
    browser,
  }) => {
    const first = await studentContext(browser)
    const second = await studentContext(browser)
    try {
      const firstPage = await first.newPage()
      const sessionId = await startLiveExam(firstPage)
      const examUrl = new RegExp(`/app/quiz/session/${sessionId}$`)

      const secondPage = await second.newPage()
      await secondPage.goto(`/app/quiz/session/${sessionId}`)
      await expect(secondPage.getByText(/Question \d/)).toBeVisible({ timeout: 15_000 })

      await firstPage.goto('/app/quiz')
      await expect(firstPage).toHaveURL(EXAM_RUNNING)
      // biome-ignore lint/suspicious/noPlaywrightWaitForTimeout: place from before R-TEST-06, it proves that nothing happens (#2282)
      await firstPage.waitForTimeout(1_500)
      await expect(firstPage).toHaveURL(EXAM_RUNNING)

      await firstPage.getByRole('link', { name: 'Return to exam' }).click()
      await expect(firstPage).toHaveURL(examUrl)
      await expect(firstPage).not.toHaveURL(EXAM_RUNNING)
    } finally {
      await first.close()
      await second.close()
    }
  })

  test('opens the report and the dashboard at once after the exam is finished', async ({
    browser,
  }) => {
    const context = await studentContext(browser)
    try {
      const page = await context.newPage()
      await startLiveExam(page)
      await finishExamInBrowser(page)
      const reportUrl = page.url()
      const other = await context.newPage()

      await Promise.all([page.reload(), other.goto('/app/dashboard')])

      await expect(page).toHaveURL(reportUrl)
      await expect(page.getByText('Internal Exam Complete')).toBeVisible()
      await expect(other).toHaveURL(/\/app\/dashboard$/)
      await expect(other.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
    } finally {
      await context.close()
    }
  })
})

test.describe('exam block screen — sign out', () => {
  test.setTimeout(120_000)
  test.beforeEach(resetAll)
  test.afterEach(resetAll)

  // Dedicated login user: sign-out revokes every session of the account (global scope), which
  // would invalidate the shared internal-exam student state used by the other specs.
  test('shows the exam-running screen again when the student signs in during the exam', async ({
    browser,
  }) => {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const page = await context.newPage()
      await page.goto('/')
      await page.getByLabel('Email address').fill(LOGIN_TEST_EMAIL)
      await page.getByLabel('Password', { exact: true }).fill(LOGIN_TEST_PASSWORD)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await page.waitForURL('**/app/dashboard', { timeout: 15_000 })
      await startLiveExam(page, LOGIN_TEST_EMAIL)

      await page.goto('/app/dashboard')
      await expect(page).toHaveURL(EXAM_RUNNING)
      await page.getByRole('button', { name: 'Sign out' }).click()
      await expect(page).toHaveURL(/\/$/, { timeout: 15_000 })

      await page.getByLabel('Email address').fill(LOGIN_TEST_EMAIL)
      await page.getByLabel('Password', { exact: true }).fill(LOGIN_TEST_PASSWORD)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await expect(page).toHaveURL(EXAM_RUNNING, { timeout: 15_000 })
      await expect(page.getByText('You have an exam running.')).toBeVisible()
    } finally {
      await context.close()
    }
  })
})

test.describe('exam block screen — other exams block nothing', () => {
  test.setTimeout(120_000)
  test.describe.configure({ mode: 'serial' })
  test.beforeEach(resetAll)
  test.afterEach(resetAll)

  async function expectNothingBlocked(page: Page): Promise<void> {
    await page.goto('/app/dashboard')
    await expect(page).toHaveURL(/\/app\/dashboard$/)
    await page.goto('/app/reports')
    await expect(page).toHaveURL(/\/app\/reports$/)
    await page.goto('/app/exam-running')
    await expect(page).toHaveURL(/\/app\/dashboard$/)
  }

  test('a live mock exam is not blocked', async ({ browser }) => {
    const context = await studentContext(browser)
    try {
      const page = await context.newPage()
      await page.goto('/app/quiz')
      await selectMode(page, 'Practice Exam')
      const trigger = subjectTrigger(page, 'Practice Exam')
      await trigger.click()
      await page
        .locator('[data-testid="subject-option"]')
        .filter({ hasText: '050' })
        .first()
        .click()
      await page.getByRole('button', { name: 'Start Practice Exam' }).click()
      await page.waitForURL(SESSION_ID_URL, { timeout: 15_000 })

      await expectNothingBlocked(page)
    } finally {
      await context.close()
    }
  })

  test.describe('a live VFR RT exam', () => {
    let pool: VfrRtPool
    let orgId: string

    test.beforeAll(async () => {
      const admin = getAdminClient()
      orgId = await getEgmontOrgId(admin)
      const { data, error } = await admin
        .from('users')
        .select('id')
        .eq('email', INTERNAL_EXAM_STUDENT_EMAIL)
        .single()
      if (error || !data) throw new Error(`beforeAll student lookup: ${error?.message}`)
      pool = await seedVfrRtPool({ admin, orgId, adminUserId: data.id })
    })

    test.afterAll(async () => {
      await cleanupVfrRtPool({ admin: getAdminClient(), orgId, pool })
    })

    test('is not blocked', async ({ browser }) => {
      const context = await studentContext(browser)
      try {
        const page = await context.newPage()
        await page.goto('/app/vfr-rt')
        await selectMode(page, 'Practice Exam')
        await page.getByRole('button', { name: 'Start VFR RT Mock Exam' }).click()
        await page.waitForURL(SESSION_ID_URL, { timeout: 20_000 })

        await expectNothingBlocked(page)
      } finally {
        await context.close()
      }
    })
  })
})
