/**
 * E2E — #1397: during a live internal exam the whole app is blocked for the student by one screen
 * with a button back to the exam. Staff and an ended exam are not blocked.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import {
  resetStudentQuizSessions,
  SESSION_ID_URL,
  sessionIdFromUrl,
} from './helpers/quiz-session-id'
import { issueSittingCodeFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/admin.json' })

async function resetAll(): Promise<void> {
  await cleanupInternalExamStudentActiveSessions(await signInAsAdmin())
  await resetStudentQuizSessions(INTERNAL_EXAM_STUDENT_EMAIL)
  await cleanupE2eExamSittings()
}

async function startLiveExam(page: Page): Promise<string> {
  const { code } = await issueSittingCodeFor({
    studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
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

      await page.goto('/app/admin')
      await expect(page).not.toHaveURL(/exam-running/)
      await page.goto('/app/dashboard')
      await expect(page).not.toHaveURL(/exam-running/)
    } finally {
      await context.close()
    }
  })
})
