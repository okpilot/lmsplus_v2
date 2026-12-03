/**
 * E2E spec — End exam from the invigilation row menu (#1778, PR 3.19b; AC 13, 13b, 13c, 14, 15).
 * Seed dependency: apps/web/scripts/seed-exam-eval.ts.
 */

import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { endAttemptAs } from './helpers/ended-attempt'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import { SESSION_ID_URL, sessionIdFromUrl } from './helpers/quiz-session-id'
import { issueSittingCodeFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'
import { skipNearUtcRollover } from './helpers/utc-rollover'

test.use({ viewport: { width: 1280, height: 800 } })

const HINT = 'The candidate sees this text on their report.'
const ENDED = 'This attempt can no longer be ended here. Reload to see its current state.'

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

async function openEndDialog(page: Page) {
  const row = page.locator('tbody tr').first()
  await row.getByRole('button', { name: /^Actions for / }).click()
  await page.getByRole('menuitem', { name: 'End exam' }).click()
  return page.getByRole('dialog')
}

async function fillAndEnd(dialog: ReturnType<Page['getByRole']>, kind: string, text: string) {
  await dialog.getByRole('radio', { name: kind }).click()
  await dialog.getByRole('textbox').fill(text)
  await dialog.getByRole('button', { name: 'End exam' }).click()
}

async function adminPageFor(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ storageState: 'e2e/.auth/admin.json' })
  return ctx.newPage()
}

test.describe('End exam via the row menu', () => {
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

  test('AC 13: instructor ends technical; row updates without reload; student sees banner and text', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { code, sittingId } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
      invigilatorId: userId,
    })
    const studentCtx = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    const page = await signInAsInstructor(browser)
    try {
      const student = await startExam(studentCtx, code)
      const sessionId = sessionIdFromUrl(student.url())
      await page.goto(`/app/invigilation/${sittingId}`)
      const dialog = await openEndDialog(page)
      await expect(dialog).toContainText(HINT)
      await fillAndEnd(dialog, 'Technical or medical', 'E2E: power cut')
      await expect(dialog).toHaveCount(0)
      const row = page.locator('tbody tr').first()
      await expect(row).toContainText('Voided · technical')
      await page.reload()
      await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
      await expect(page.locator('tbody tr').first()).toContainText('Voided · technical')
      await row.getByRole('button', { name: /^Actions for / }).click()
      await expect(page.getByRole('menuitem', { name: 'End exam' })).toHaveCount(0)
      await page.keyboard.press('Escape')

      await expect(student).toHaveURL(new RegExp(`report\\?session=${sessionId}`), {
        timeout: 20_000,
      })
      await expect(student.getByText('Reason: E2E: power cut')).toBeVisible()
      await expect(student.getByText('Voided', { exact: true }).first()).toBeVisible()
    } finally {
      await page.context().close()
      await studentCtx.close()
    }
  })

  test('AC 13b: instructor ends misconduct; row and student read "Ended by invigilator"', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { code, sittingId } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
      invigilatorId: userId,
    })
    const studentCtx = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    const page = await signInAsInstructor(browser)
    try {
      const student = await startExam(studentCtx, code)
      await page.goto(`/app/invigilation/${sittingId}`)
      const dialog = await openEndDialog(page)
      await dialog.getByRole('radio', { name: 'Misconduct' }).click()
      await expect(dialog).toContainText('counts as an attempt')
      await dialog.getByRole('textbox').fill('E2E: phone at the desk')
      await dialog.getByRole('button', { name: 'End exam' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('tbody tr').first()).toContainText('Ended by invigilator')
      await expect(student.getByText('Ended by invigilator').first()).toBeVisible({
        timeout: 20_000,
      })
      await expect(student.getByText('Reason: E2E: phone at the desk')).toBeVisible()
      await expect(student.getByText('Failed')).toHaveCount(0)
      await expect(student.getByText(/\d+%/)).toHaveCount(0)
    } finally {
      await page.context().close()
      await studentCtx.close()
    }
  })

  test('AC 13c: ending an already-ended attempt shows the ended copy', async ({ browser }) => {
    const { userId } = await ensureInstructorTestUser()
    const { code, sittingId } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
      invigilatorId: userId,
    })
    const studentCtx = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    const page = await signInAsInstructor(browser)
    try {
      const student = await startExam(studentCtx, code)
      const sessionId = sessionIdFromUrl(student.url())
      await page.goto(`/app/invigilation/${sittingId}`)
      const dialog = await openEndDialog(page)
      await endAttemptAs('admin', sessionId, 'misconduct', 'E2E: ended first')
      await fillAndEnd(dialog, 'Misconduct', 'E2E: too late')
      await expect(dialog.getByRole('alert')).toHaveText(ENDED)
      await expect(dialog.getByRole('textbox')).toHaveValue('E2E: too late')
    } finally {
      await page.context().close()
      await studentCtx.close()
    }
  })

  test('AC 14: an admin who is not the invigilator ends misconduct; reads "Ended by administrator"', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { code, sittingId } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
      invigilatorId: userId,
    })
    const studentCtx = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
    })
    const page = await adminPageFor(browser)
    try {
      const student = await startExam(studentCtx, code)
      await page.goto(`/app/invigilation/${sittingId}`)
      const dialog = await openEndDialog(page)
      await fillAndEnd(dialog, 'Misconduct', 'E2E: admin ended')
      await expect(dialog).toHaveCount(0)
      const row = page.locator('tbody tr').first()
      await expect(row).toContainText('Ended by administrator')
      await expect(row).toContainText('—')
      await expect(student.getByText('Ended by administrator').first()).toBeVisible({
        timeout: 20_000,
      })
      await expect(student.getByText('Reason: E2E: admin ended')).toBeVisible()
    } finally {
      await page.context().close()
      await studentCtx.close()
    }
  })

  test("AC 15: an instructor opening another invigilator's sitting gets not found and no End control", async ({
    browser,
  }) => {
    const { sittingId } = await seedSitting({
      status: 'open',
      people: [{ name: 'E2E End Foreign', entries: [{ state: 'running' }] }],
    })
    const page = await signInAsInstructor(browser)
    try {
      await page.goto(`/app/invigilation/${sittingId}`)
      await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({
        timeout: 10_000,
      })
      await expect(page.getByRole('menuitem', { name: 'End exam' })).toHaveCount(0)
    } finally {
      await page.context().close()
    }
  })
})
