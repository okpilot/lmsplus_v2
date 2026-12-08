/**
 * E2E spec — Internal Exam reports are separated from Practice Exam reports.
 *
 * Covers: a student with both a `mock_exam` (practice) attempt AND an
 * `internal_exam` attempt sees:
 *   - /app/reports lists ONLY the practice attempt (filter excludes
 *     internal_exam — see lib/queries/reports.ts).
 *   - /app/internal-exam My Reports tab lists ONLY the internal attempt.
 *
 * Seed dependency: apps/web/scripts/seed-exam-eval.ts. Assumes admin
 * (admin@lmsplus.local) and the dedicated internal-exam student fixture
 * (e2e-internal-exam@lmsplus.local) — see helpers/supabase.ts.
 *
 * NOTE: requires migrations 057a..065 to be applied before this spec passes.
 *
 * Auth: admin storage is the default; a separate student context is opened
 * (internal-exam-student.json) for the student-side assertions.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { issueSittingCodeFor } from './helpers/sitting-code'
import { subjectTrigger } from './helpers/subject-trigger'
import {
  cleanupInternalExamStudentActiveSessions,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/admin.json' })

const SUBJECT_LABEL_FRAGMENT = 'Meteorology'

/** Service-role seed: an open sitting holding the student with a live code (no UI, no RPC). */
async function issueCode(): Promise<string> {
  const { code } = await issueSittingCodeFor({
    studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
    subjectFragment: SUBJECT_LABEL_FRAGMENT,
  })
  return code
}

async function openStudentContext(
  browser: BrowserContext['browser'],
): Promise<{ context: BrowserContext; page: Page }> {
  if (!browser) throw new Error('browser is null')
  const context = await browser.newContext({
    storageState: 'e2e/.auth/internal-exam-student.json',
  })
  // With trace: 'on-first-retry' the runner traces only retry 1; trace run 0 by hand so the two never collide. See #587.
  if (test.info().retry === 0) {
    await context.tracing
      .start({ screenshots: true, snapshots: true, sources: true })
      .catch(() => {})
  }
  const page = await context.newPage()
  return { context, page }
}

async function runPracticeExamToCompletion(page: Page): Promise<void> {
  await page.goto('/app/quiz')
  await expect(page.getByRole('heading', { name: 'Quiz' })).toBeVisible()

  const examMode = page.getByRole('button', { name: 'Practice Exam', exact: true })
  await examMode.click()
  await expect(examMode).toHaveAttribute('aria-pressed', 'true')
  await subjectTrigger(page, 'Practice Exam').click()
  await page.locator('[data-testid="subject-option"]').filter({ hasText: '050' }).first().click()
  await expect(page.getByText('Practice Exam Parameters')).toBeVisible({ timeout: 5_000 })
  await page.getByRole('button', { name: 'Start Practice Exam' }).click()
  await page.waitForURL(/\/app\/quiz\/session/, { timeout: 15_000 })
  await expect(page.getByText(/Question \d/)).toBeVisible({ timeout: 10_000 })

  await page.locator('button[data-testid^="option-"]').first().click()
  await page.getByRole('button', { name: 'Confirm Answer' }).click()
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: 'Finish Practice Exam' }).click()
  await page.getByRole('button', { name: 'Submit Practice Exam' }).click()
  // Unanswered-confirm warning fires when answeredCount < totalQuestions.
  await page.getByRole('button', { name: 'Submit anyway' }).click()
  await page.waitForURL(/\/app\/quiz\/report\?session=/, { timeout: 30_000 })
}

async function runInternalExamToCompletion(page: Page, code: string): Promise<void> {
  await page.goto('/app/internal-exam')
  await expect(page.getByRole('heading', { name: 'Internal Exam' })).toBeVisible()
  await page.getByTestId('start-button').first().click()
  await expect(page.getByTestId('code-entry-form')).toBeVisible()
  await page.getByTestId('code-input').fill(code)
  await page.getByRole('checkbox', { name: /I have read and accept these conditions\./i }).click()
  await page.getByRole('button', { name: 'Start exam' }).click()
  await page.waitForURL(/\/app\/quiz\/session/, { timeout: 15_000 })
  await expect(page.getByText(/Question \d/)).toBeVisible({ timeout: 10_000 })

  await page.locator('button[data-testid^="option-"]').first().click()
  await page.getByRole('button', { name: 'Confirm Answer' }).click()
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: 'Finish Internal Exam' }).click()
  await page.getByRole('button', { name: 'Submit Internal Exam' }).click()
  // Unanswered-confirm warning fires when answeredCount < totalQuestions.
  await page.getByRole('button', { name: 'Submit anyway' }).click()
  await page.waitForURL(/\/app\/internal-exam\/report\?session=/, { timeout: 30_000 })
}

test.describe('internal exam — reports separation', () => {
  test.setTimeout(180_000)

  // Stale-session cleanup — see issue #587.
  test.beforeEach(async () => {
    const adminClient = await signInAsAdmin()
    await cleanupInternalExamStudentActiveSessions(adminClient)
    await cleanupE2eExamSittings()
  })

  test.afterEach(async () => {
    await cleanupE2eExamSittings()
  })

  test('practice attempt shows only on /app/reports; internal attempt only on /app/internal-exam', async ({
    context: adminCtx,
  }) => {
    const code = await issueCode()

    const { context: studentCtx, page } = await openStudentContext(adminCtx.browser())
    try {
      // Run a practice exam first — this creates a mock_exam quiz_sessions row.
      await runPracticeExamToCompletion(page)

      // Run an internal exam — this creates an internal_exam quiz_sessions row.
      await runInternalExamToCompletion(page, code)

      // ── /app/reports lists ONLY mock_exam (practice) attempts ───────────────
      await page.goto('/app/reports')
      await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible()

      // Scope assertions to the page's <main> region so we don't pick up sidebar
      // nav links or other layout chrome.
      const reportsMain = page.getByRole('main')
      // Practice Exam label should be present in the reports list.
      await expect(reportsMain.getByText('Practice Exam').first()).toBeVisible({
        timeout: 10_000,
      })
      // Internal Exam label must NOT appear inside the reports list itself.
      await expect(reportsMain.getByText('Internal Exam', { exact: true })).toHaveCount(0)

      // ── /app/internal-exam My Reports tab lists ONLY internal_exam ──────────
      await page.goto('/app/internal-exam')
      await expect(page.getByRole('heading', { name: 'Internal Exam' })).toBeVisible()
      await page.getByTestId('tab-reports').click()
      await expect(page.getByTestId('tabpanel-reports')).toBeVisible()

      // At least one internal-exam report row.
      const reportRows = page.locator('[data-testid^="report-row-"]')
      await expect(reportRows.first()).toBeVisible({ timeout: 10_000 })
      // There must be NO "Practice Exam" copy in the My Reports tab — internal
      // exam history is internal-only.
      await expect(
        page.getByTestId('tabpanel-reports').getByText('Practice Exam', { exact: true }),
      ).toHaveCount(0)
    } finally {
      if (test.info().retry === 0) {
        await studentCtx.tracing
          .stop({ path: test.info().outputPath('student-trace.zip') })
          .catch(() => {})
      }
      await studentCtx.close()
    }
  })
})
