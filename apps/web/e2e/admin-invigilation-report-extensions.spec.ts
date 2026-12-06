/**
 * E2E spec — staff report lists time extensions (#1951).
 * Seed dependency: apps/web/scripts/seed-exam-eval.ts. Needs workers=1.
 */

import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { endAttemptAs } from './helpers/ended-attempt'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser, signInAsInstructorClient } from './helpers/instructor-supabase'
import { SESSION_ID_URL, sessionIdFromUrl } from './helpers/quiz-session-id'
import { issueSittingCodeFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'
import { skipNearUtcRollover } from './helpers/utc-rollover'

test.use({ viewport: { width: 1280, height: 800 } })

const REASON = 'E2E: report extension reason'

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

async function seedEndedAttempt(browser: Browser, extend: boolean) {
  const { userId } = await ensureInstructorTestUser()
  const { code, sittingId } = await issueSittingCodeFor({
    studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
    subjectFragment: 'Meteorology',
    invigilatorId: userId,
  })
  const studentCtx = await browser.newContext({
    storageState: 'e2e/.auth/internal-exam-student.json',
  })
  try {
    const student = await startExam(studentCtx, code)
    const sessionId = sessionIdFromUrl(student.url())
    if (extend) {
      const staff = await signInAsInstructorClient()
      const { error } = await staff.rpc('extend_internal_attempt', {
        p_session_id: sessionId,
        p_seconds: 600,
        p_reason: REASON,
      })
      if (error) throw new Error(`extend_internal_attempt: ${error.message}`)
    }
    await endAttemptAs('invigilator', sessionId, 'technical', 'E2E: report extensions')
    return { sittingId, sessionId }
  } finally {
    await studentCtx.close()
  }
}

test.describe('Staff report time extensions', () => {
  test.setTimeout(180_000)

  test.beforeAll(async () => {
    await ensureInstructorTestUser()
  })
  test.beforeEach(async () => {
    skipNearUtcRollover()
    await cleanupInternalExamStudentActiveSessions(await signInAsAdmin())
    await cleanupE2eExamSittings()
  })
  test.afterEach(async () => {
    await cleanupE2eExamSittings()
  })

  test('invigilator report lists the granted extension with minutes and reason, and survives reload', async ({
    browser,
  }) => {
    const { sittingId, sessionId } = await seedEndedAttempt(browser, true)
    const page = await signInAsInstructor(browser)
    try {
      const url = new RegExp(`/app/invigilation/${sittingId}/report\\?session=${sessionId}`)
      await page.goto(`/app/invigilation/${sittingId}/report?session=${sessionId}`)
      await expect(page).toHaveURL(url)
      await expect(page.getByRole('heading', { name: 'Time extensions' })).toBeVisible()
      await expect(page.getByText(/\+10 min/)).toBeVisible()
      await expect(page.getByText(REASON)).toBeVisible()
      await page.reload()
      await expect(page).toHaveURL(url)
      await expect(page.getByRole('heading', { name: 'Time extensions' })).toBeVisible()
      await expect(page.getByText(REASON)).toBeVisible()
    } finally {
      await page.context().close()
    }
  })

  test('invigilator report of an attempt without extensions has no Time extensions section', async ({
    browser,
  }) => {
    const { sittingId, sessionId } = await seedEndedAttempt(browser, false)
    const page = await signInAsInstructor(browser)
    try {
      await page.goto(`/app/invigilation/${sittingId}/report?session=${sessionId}`)
      await expect(page).toHaveURL(
        new RegExp(`/app/invigilation/${sittingId}/report\\?session=${sessionId}`),
      )
      await expect(page.getByText('Voided').first()).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Time extensions' })).toHaveCount(0)
    } finally {
      await page.context().close()
    }
  })

  test.describe('as admin', () => {
    test.use({ storageState: 'e2e/.auth/admin.json' })

    test('admin session and internal-exam reports list the granted extension', async ({
      browser,
      page,
    }) => {
      const { sessionId } = await seedEndedAttempt(browser, true)
      await page.goto(`/app/admin/dashboard/sessions/${sessionId}`)
      await expect(page).toHaveURL(new RegExp(`/app/admin/dashboard/sessions/${sessionId}$`))
      await expect(page.getByRole('heading', { name: 'Time extensions' })).toBeVisible()
      await expect(page.getByText(/\+10 min/)).toBeVisible()
      await expect(page.getByText(REASON)).toBeVisible()
      await page.reload()
      await expect(page.getByText(REASON)).toBeVisible()

      const examUrl = new RegExp(`/app/admin/internal-exams/report\\?session=${sessionId}`)
      await page.goto(`/app/admin/internal-exams/report?session=${sessionId}`)
      await expect(page).toHaveURL(examUrl)
      await expect(page.getByRole('heading', { name: 'Time extensions' })).toBeVisible()
      await expect(page.getByText(/\+10 min/)).toBeVisible()
      await expect(page.getByText(REASON)).toBeVisible()
      await page.reload()
      await expect(page).toHaveURL(examUrl)
      await expect(page.getByText(REASON)).toBeVisible()
    })
  })
})
