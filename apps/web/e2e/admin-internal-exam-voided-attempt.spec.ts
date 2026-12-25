/**
 * E2E — a voided internal-exam attempt shows "Voided" and no score; the admin report shows the no-answers line instead of a breakdown (#1781).
 * Lifecycle: student starts a sitting-code attempt -> admin voids the code mid-attempt ->
 * student My Reports row, student report, admin Attempts row and admin report all show Voided; the student report has no breakdown.
 * Seed: apps/web/scripts/seed-e2e.ts. Auth: admin storage; the student gets its own context.
 */
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { must } from './helpers/narrow'
import { issueSittingCodeFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  getAdminClient,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/admin.json' })

const SUBJECT_LABEL_FRAGMENT = 'Meteorology'
const STUDENT_REPORT_URL = /\/app\/internal-exam\/report\?session=[0-9a-f-]+/
const ADMIN_REPORT_URL = /\/app\/admin\/internal-exams\/report\?session=[0-9a-f-]+/

async function openStudentContext(
  browser: Browser | null,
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
  return { context, page: await context.newPage() }
}

async function startAttempt(page: Page, code: string): Promise<void> {
  await page.goto('/app/internal-exam')
  await page.getByTestId('start-button').first().click()
  await page.getByTestId('code-input').fill(code)
  await page.getByRole('checkbox', { name: /I have read and accept these conditions\./i }).click()
  await page.getByRole('button', { name: 'Start exam' }).click()
  await page.waitForURL(/\/app\/quiz\/session/, { timeout: 15_000 })
  await expect(page.getByText(/Question \d/)).toBeVisible({ timeout: 10_000 })
  await page.locator('button[data-testid^="option-"]').first().click()
  await page.getByRole('button', { name: 'Confirm Answer' }).click()
  await expect(page.getByRole('button', { name: 'Confirm Answer' })).toHaveCount(0)
}

async function reportRowIds(page: Page): Promise<string[]> {
  await page.goto('/app/internal-exam')
  await page.getByTestId('tab-reports').click()
  await expect(
    page.locator('[data-testid^="report-row-"], [data-testid="reports-empty"]').first(),
  ).toBeVisible()
  const ids = await page
    .locator('[data-testid^="report-row-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid') ?? ''))
  return ids
}

async function adminVoidCode(adminPage: Page, code: string): Promise<void> {
  await adminPage.goto('/app/admin/internal-exams?tab=codes')
  const codeRow = adminPage.locator('tr', { hasText: code })
  await expect(codeRow).toBeVisible({ timeout: 10_000 })
  await codeRow.getByRole('button', { name: 'Void' }).click()
  await adminPage.getByLabel('Reason').fill('E2E spec — voided attempt shows Voided')
  await adminPage.getByRole('button', { name: 'Void code' }).click()
  await expect(adminPage.getByText(/Code voided/)).toBeVisible({ timeout: 10_000 })
}

async function expectVoidedAdminReport(page: Page): Promise<void> {
  const main = page.getByRole('main')
  await expect(main.getByText('Voided', { exact: true })).toBeVisible()
  await expect(main.getByText(/\d+%/)).toHaveCount(0)
  await expect(main.getByText('Voided. No graded answers to show.')).toBeVisible()
  await expect(main.getByText('Question Breakdown')).toHaveCount(0)
}

async function expectVoidedReport(page: Page): Promise<void> {
  const main = page.getByRole('main')
  await expect(main.getByText('Voided', { exact: true })).toBeVisible()
  await expect(main.getByText('Question Breakdown')).toHaveCount(0)
  await expect(main.getByText(/\d+%/)).toHaveCount(0)
}

test.describe('internal exam — voided attempt', () => {
  test.setTimeout(150_000)

  let sessionId: string | null = null

  test.beforeEach(async () => {
    sessionId = null
    await cleanupInternalExamStudentActiveSessions(await signInAsAdmin())
    await cleanupE2eExamSittings()
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      await cleanupE2eExamSittings()
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await cleanupInternalExamStudentActiveSessions(await signInAsAdmin())
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      if (sessionId) {
        const { data, error } = await getAdminClient()
          .from('quiz_sessions')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', sessionId)
          .select('id')
        if (error) throw new Error(error.message)
        if (!data || data.length === 0)
          throw new Error(`quiz_sessions ${sessionId} not soft-deleted`)
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  test('a voided attempt reads Voided for the student and the admin, with no score; the admin report shows the no-answers line', async ({
    page: adminPage,
    context: adminCtx,
  }) => {
    const { code } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT_LABEL_FRAGMENT,
    })
    const { context: studentCtx, page } = await openStudentContext(adminCtx.browser())
    try {
      const staleRows = await reportRowIds(page)
      await startAttempt(page, code)
      await adminVoidCode(adminPage, code)

      // Student: My Reports row says Voided, survives a reload, opens a Voided report.
      const freshIds = (await reportRowIds(page)).filter((id) => !staleRows.includes(id))
      expect(freshIds).toHaveLength(1)
      sessionId = must(freshIds[0], 'fresh report row id').replace('report-row-', '')
      const row = page.getByTestId(`report-row-${sessionId}`)
      await expect(row.getByText('Voided', { exact: true })).toBeVisible({ timeout: 10_000 })
      await expect(row.getByText(/Passed|Failed/)).toHaveCount(0)
      await expect(row.getByText(/^#\d+$/)).toHaveCount(0)
      await expect(row.getByRole('cell').nth(1)).toHaveText('—')
      await page.reload()
      await page.getByTestId('tab-reports').click()
      await expect(row.getByText('Voided', { exact: true })).toBeVisible()
      await expect(row.getByText(/^#\d+$/)).toHaveCount(0)
      await row.click()
      await expect(page).toHaveURL(STUDENT_REPORT_URL)
      expect(new URL(page.url()).searchParams.get('session')).toBe(sessionId)
      await expectVoidedReport(page)
      await page.reload()
      await expect(page).toHaveURL(STUDENT_REPORT_URL)
      await expectVoidedReport(page)

      // Admin: Attempts row says Voided and opens a Voided report.
      await adminPage.goto('/app/admin/internal-exams?tab=attempts')
      const adminRow = adminPage.locator('tr', {
        has: adminPage.locator(`a[href$="session=${sessionId}"]`),
      })
      await expect(adminRow.getByText('Voided', { exact: true })).toBeVisible({ timeout: 10_000 })
      await adminPage.reload()
      await expect(adminRow.getByText('Voided', { exact: true })).toBeVisible()
      await adminRow.click()
      await expect(adminPage).toHaveURL(ADMIN_REPORT_URL)
      await expectVoidedAdminReport(adminPage)

      // Admin dashboard: Recent Activity row says Voided with no score, survives a reload.
      const sessionHref = `/app/admin/dashboard/sessions/${sessionId}`
      await adminPage.goto('/app/admin/dashboard')
      const activityRow = adminPage.locator(`a[href="${sessionHref}"]`)
      await expect(activityRow.getByText('Voided', { exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await expect(activityRow.getByText(/\d+%/)).toHaveCount(0)
      await adminPage.reload()
      await expect(activityRow.getByText('Voided', { exact: true })).toBeVisible()

      const { data: student, error } = await getAdminClient()
        .from('users')
        .select('id')
        .eq('email', INTERNAL_EXAM_STUDENT_EMAIL)
        .is('deleted_at', null)
        .single()
      if (error || !student) throw new Error(`student lookup failed: ${error?.message}`)
      await adminPage.goto(`/app/admin/dashboard/students/${student.id}`)
      const detailRow = adminPage
        .locator('tbody tr')
        .filter({ has: adminPage.getByText('Voided', { exact: true }) })
        .first()
      await expect(detailRow.getByText('Voided', { exact: true })).toBeVisible({ timeout: 15_000 })
      await expect(detailRow.getByText(/\d+%/)).toHaveCount(0)
      await expect(detailRow.getByRole('cell').nth(5)).toHaveText('\u2014')
      await adminPage.reload()
      await expect(detailRow.getByText('Voided', { exact: true })).toBeVisible()
      await detailRow.click()
      await expect(adminPage).toHaveURL(new RegExp(`${sessionHref}$`))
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
