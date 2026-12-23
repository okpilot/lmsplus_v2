/**
 * E2E — #2207: a student whose internal-exam time is over sees the block page with a button that
 * shows the result. The screen survives a reload; the button opens the internal-exam report.
 */

import { expect, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { runCleanupSteps } from './helpers/exam-sitting-flow-seed'
import {
  resetStudentQuizSessions,
  SESSION_ID_URL,
  sessionIdFromUrl,
} from './helpers/quiz-session-id'
import { issueSittingCodeFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  getAdminClient,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'
import { backdateSession } from './redteam/helpers/audit-helpers'

test.use({ storageState: 'e2e/.auth/admin.json' })

const STUDENT_STATE = 'e2e/.auth/internal-exam-student.json'
const EXAM_RUNNING = /\/app\/exam-running$/

async function resetAll(): Promise<void> {
  await runCleanupSteps([
    async () => cleanupInternalExamStudentActiveSessions(await signInAsAdmin()),
    () => resetStudentQuizSessions(INTERNAL_EXAM_STUDENT_EMAIL),
    cleanupE2eExamSittings,
  ])
}

test.describe('overdue internal exam', () => {
  test.setTimeout(120_000)
  test.beforeEach(resetAll)
  test.afterEach(resetAll)

  test('shows the result button when the exam time is over and opens the report on click', async ({
    browser,
  }) => {
    const context = await browser.newContext({ storageState: STUDENT_STATE })
    try {
      const page = await context.newPage()
      const { code } = await issueSittingCodeFor({
        studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
        subjectFragment: 'Meteorology',
      })
      await page.goto('/app/internal-exam')
      await page.getByTestId('start-button').first().click()
      await page.getByTestId('code-input').fill(code)
      await page
        .getByRole('checkbox', { name: /I have read and accept these conditions\./i })
        .click()
      await page.getByRole('button', { name: 'Start exam' }).click()
      await page.waitForURL(SESSION_ID_URL, { timeout: 15_000 })
      const sessionId = sessionIdFromUrl(page.url())
      await backdateSession(getAdminClient(), sessionId)

      await page.goto('/app/dashboard')
      await expect(page).toHaveURL(EXAM_RUNNING)
      await expect(page.getByText('Your exam time is over.')).toBeVisible()
      await page.reload()
      await expect(page).toHaveURL(EXAM_RUNNING)
      await expect(page.getByText('Your exam time is over.')).toBeVisible()

      await page.getByRole('button', { name: 'Show my result' }).click()

      await expect(page).toHaveURL(
        new RegExp(`/app/internal-exam/report\\?session=${sessionId}$`),
        { timeout: 30_000 },
      )
      await expect(page.getByText('Internal Exam Complete')).toBeVisible()

      // After the end the app is open again.
      await page.goto('/app/dashboard')
      await expect(page).toHaveURL(/\/app\/dashboard$/)
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
    } finally {
      await context.close()
    }
  })
})
