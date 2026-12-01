/**
 * E2E spec — end-reason labels across voided-session surfaces (#1778, PR 3.19a; AC 12b, 14).
 *
 * Student starts an attempt, service-role `end_internal_attempt` ends it (no End UI yet),
 * then every label surface is read. Seed dependency: apps/web/scripts/seed-exam-eval.ts.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { endAttemptAsAdmin } from './helpers/ended-attempt'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { SESSION_ID_URL, sessionIdFromUrl } from './helpers/quiz-session-id'
import { issueSittingCodeFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/admin.json', viewport: { width: 1280, height: 800 } })

async function startExam(context: BrowserContext, code: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto('/app/internal-exam')
  await page.getByTestId('start-button').first().click()
  await page.getByTestId('code-input').fill(code)
  await page.getByRole('checkbox', { name: /I have read and accept these conditions\./i }).click()
  await page.getByRole('button', { name: 'Start exam' }).click()
  await page.waitForURL(SESSION_ID_URL, { timeout: 15_000 })
  await expect(page.getByText(/Question \d/)).toBeVisible({ timeout: 10_000 })
  return page
}

test.describe('end-reason labels', () => {
  test.setTimeout(180_000)

  test.beforeEach(async () => {
    await cleanupInternalExamStudentActiveSessions(await signInAsAdmin())
    await cleanupE2eExamSittings()
  })
  test.afterEach(async () => {
    await cleanupE2eExamSittings()
  })

  test('misconduct end reads "Ended by invigilator" on every surface, never Voided or Failed', async ({
    browser,
    page: adminPage,
  }) => {
    const { code, sittingId } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
    })
    const studentCtx = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    try {
      const page = await startExam(studentCtx, code)
      const sessionId = sessionIdFromUrl(page.url())
      await endAttemptAsAdmin(sessionId, 'misconduct', 'E2E: phone at the desk')

      await page.goto(`/app/internal-exam/report?session=${sessionId}`)
      await expect(page.getByText('Reason: E2E: phone at the desk')).toBeVisible()
      await expect(page.getByText('Ended by invigilator').first()).toBeVisible()
      await expect(page.getByText('Failed')).toHaveCount(0)
      await expect(page.getByText('Voided', { exact: true })).toHaveCount(0)
      await expect(page.getByText(/\d+%/)).toHaveCount(0)
      await page.reload()
      await expect(page.getByText('Reason: E2E: phone at the desk')).toBeVisible()
      await expect(page.getByText('Ended by invigilator').first()).toBeVisible()
      await expect(page.getByText('Failed')).toHaveCount(0)
      await expect(page.getByText('Voided', { exact: true })).toHaveCount(0)

      await page.goto('/app/internal-exam')
      await page.getByTestId('tab-reports').click()
      await expect(
        page.getByTestId(`report-row-${sessionId}`).getByText('Ended by invigilator'),
      ).toBeVisible()

      await adminPage.goto(`/app/invigilation/${sittingId}`)
      const rosterRow = adminPage.getByRole('row').filter({ hasText: /Ended by invigilator/ })
      await expect(rosterRow).toBeVisible()
      await expect(rosterRow).not.toContainText(/voided/i)
      await adminPage
        .getByRole('button', { name: /details for/i })
        .first()
        .click()
      await expect(
        adminPage.getByText('End reason: Misconduct — E2E: phone at the desk'),
      ).toBeVisible()

      await adminPage.goto('/app/admin/internal-exams?tab=attempts')
      const attemptRow = adminPage.locator('tr', {
        has: adminPage.locator(`a[href$="session=${sessionId}"]`),
      })
      await expect(attemptRow.getByText('Ended by invigilator')).toBeVisible()

      await adminPage.goto(`/app/admin/internal-exams/sittings/${sittingId}`)
      const personRow = adminPage.getByRole('row').filter({ hasText: '1 attempt ended' })
      await expect(personRow).toBeVisible()
      await personRow.getByRole('button', { name: /Show exams for/ }).click()
      await expect(adminPage.getByText('Ended by invigilator')).toBeVisible()
    } finally {
      await studentCtx.close()
    }
  })

  test('technical end reads "Voided" on the report and "Voided · technical" on the roster', async ({
    browser,
    page: adminPage,
  }) => {
    const { code, sittingId } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
    })
    const studentCtx = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    try {
      const page = await startExam(studentCtx, code)
      const sessionId = sessionIdFromUrl(page.url())
      await endAttemptAsAdmin(sessionId, 'technical', 'E2E: power cut')

      await page.goto(`/app/internal-exam/report?session=${sessionId}`)
      await expect(page.getByText('Reason: E2E: power cut')).toBeVisible()
      await expect(page.getByText('Voided', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('Ended by invigilator')).toHaveCount(0)

      await adminPage.goto(`/app/invigilation/${sittingId}`)
      await expect(adminPage.getByText('Voided · technical')).toBeVisible()
    } finally {
      await studentCtx.close()
    }
  })
})
