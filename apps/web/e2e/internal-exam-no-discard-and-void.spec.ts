/**
 * E2E spec — Internal Exam: no-discard guarantee + admin void mid-session.
 *
 * Covers:
 *   (a) During an active internal exam, the FinishQuizDialog must NOT show a
 *       Discard button (only Submit + Return). Internal exams are by-design
 *       non-discardable for the student — finish-quiz-dialog.tsx gates this on
 *       canDiscard = canDismiss && !isInternalExam.
 *   (b) When the admin voids the code mid-session, the student's next
 *       interaction (continuing to answer + finishing) surfaces the
 *       cancellation: server-side complete_internal_exam_session enforces
 *       voided sessions, so the submit will surface an error or the session
 *       lands on a report flagged as terminated.
 *
 * Seed dependency: apps/web/scripts/seed-exam-eval.ts. Assumes admin
 * (admin@lmsplus.local) and the dedicated internal-exam student fixture
 * (e2e-internal-exam@lmsplus.local) — see helpers/supabase.ts.
 *
 * NOTE: requires migrations 057a..065 to be applied before this spec passes.
 *
 * Auth: admin storage is the default; a separate student context is opened
 * for the in-session checks (uses internal-exam-student.json, not user.json).
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { insertLegacyCodeFor, issueSittingCodeFor } from './helpers/sitting-code'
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

async function startInternalExamAsStudent(page: Page, code: string): Promise<void> {
  await page.goto('/app/internal-exam')
  await expect(page.getByRole('heading', { name: 'Internal Exam' })).toBeVisible()
  await page.getByTestId('start-button').first().click()
  await expect(page.getByTestId('code-entry-form')).toBeVisible()
  await page.getByTestId('code-input').fill(code)
  const declaration = page.getByRole('checkbox', {
    name: /I have read and accept these conditions\./i,
  })
  if ((await declaration.count()) > 0) await declaration.click()
  await page.getByRole('button', { name: 'Start exam' }).click()
  await page.waitForURL(/\/app\/quiz\/session/, { timeout: 15_000 })
  await expect(page.getByText(/Question \d/)).toBeVisible({ timeout: 10_000 })
}

test.describe('internal exam — no-discard + admin void', () => {
  test.setTimeout(120_000)

  // Stale-session cleanup — see issue #587.
  test.beforeEach(async () => {
    const adminClient = await signInAsAdmin()
    await cleanupInternalExamStudentActiveSessions(adminClient)
    await cleanupE2eExamSittings()
  })

  // The void test uses a legacy code. A consumed sitting code keeps Void only while its attempt
  // is still running (decision 264); that exception is covered by void-code.test.ts.
  test.afterEach(async () => {
    const errors: string[] = []
    try {
      await cleanupE2eExamSittings()
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    // Voids a redeemed legacy code (ends its session), then soft-deletes legacy codes.
    try {
      await cleanupInternalExamStudentActiveSessions(await signInAsAdmin())
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  // ── (a) Discard button is hidden in the finish dialog ─────────────────────

  test('FinishQuizDialog hides Discard but shows Submit and Return during an active internal exam', async ({
    context: adminCtx,
  }) => {
    const code = await issueCode()

    const { context: studentCtx, page } = await openStudentContext(adminCtx.browser())
    try {
      await startInternalExamAsStudent(page, code)

      // Open the finish dialog from the session header.
      await page.getByRole('button', { name: 'Finish Internal Exam' }).click()

      // Submit + Return must be visible. Discard must NOT.
      await expect(page.getByRole('button', { name: 'Submit Internal Exam' })).toBeVisible({
        timeout: 5_000,
      })
      await expect(page.getByRole('button', { name: 'Return to Internal Exam' })).toBeVisible()
      await expect(page.getByRole('button', { name: /^Discard /i })).toHaveCount(0)
    } finally {
      if (test.info().retry === 0) {
        await studentCtx.tracing
          .stop({ path: test.info().outputPath('student-trace.zip') })
          .catch(() => {})
      }
      await studentCtx.close()
    }
  })

  // ── (b) Admin voids the code mid-session ──────────────────────────────────

  test('admin voiding the code mid-session surfaces the cancellation to the student', async ({
    page: adminPage,
    context: adminCtx,
  }) => {
    const code = await insertLegacyCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT_LABEL_FRAGMENT,
    })

    const { context: studentCtx, page } = await openStudentContext(adminCtx.browser())
    try {
      await startInternalExamAsStudent(page, code)

      // Buffer an answer so the session is not 0-answer. In exam mode, the
      // Confirm step is what increments answeredCount — selection alone is not
      // enough to enable the Submit button in the finish dialog.
      await page.locator('button[data-testid^="option-"]').first().click()
      await page.getByRole('button', { name: 'Confirm Answer' }).click()
      await page.waitForTimeout(300)

      // Admin: navigate to internal-exams, void the freshly issued code.
      await adminPage.goto('/app/admin/internal-exams?tab=codes')
      await expect(adminPage.getByRole('heading', { name: 'Internal Exams' })).toBeVisible()

      // Find the row containing this code and click its Void button.
      const codeRow = adminPage.locator('tr', { hasText: code })
      await expect(codeRow).toBeVisible({ timeout: 10_000 })
      await codeRow.getByRole('button', { name: 'Void' }).click()

      // Void dialog opens — fill reason and submit.
      const reasonInput = adminPage.getByLabel('Reason')
      await reasonInput.fill('E2E spec — voiding mid-session for cancellation surface test')
      await adminPage.getByRole('button', { name: 'Void code' }).click()
      await expect(adminPage.getByText(/Code voided/)).toBeVisible({ timeout: 10_000 })

      // Student: attempt to submit the in-flight session — voided codes must
      // either land on a terminated report OR surface a server-side error.
      await page.getByRole('button', { name: 'Finish Internal Exam' }).click()
      await page.getByRole('button', { name: 'Submit Internal Exam' }).click()
      // Unanswered-confirm warning: real submit fires from "Submit anyway".
      await page.getByRole('button', { name: 'Submit anyway' }).click()

      const reportUrl = page.waitForURL(/\/app\/internal-exam\/report/, { timeout: 30_000 })
      const errorText = page
        .getByText(/voided|cancelled|cancel/i)
        .first()
        .waitFor({ state: 'visible', timeout: 30_000 })

      await Promise.race([reportUrl, errorText])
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
