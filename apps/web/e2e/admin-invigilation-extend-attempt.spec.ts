/**
 * E2E spec — Extend time from the invigilation row menu (#1778, PR 3.21; AC 9).
 * Seed dependency: apps/web/scripts/seed-exam-eval.ts. Needs workers=1.
 */

import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test'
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
  getAdminClient,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'
import { skipNearUtcRollover } from './helpers/utc-rollover'

test.use({ viewport: { width: 1280, height: 800 } })

const CLOCK = /^(?:(\d+):)?(\d{2}):(\d{2})$/

function clockSeconds(text: string): number {
  const m = CLOCK.exec(text.trim())
  if (!m) throw new Error(`not a clock: "${text}"`)
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

async function rowClockSeconds(row: Locator): Promise<number> {
  const timer = row.locator('span.tabular-nums').filter({ hasText: CLOCK }).first()
  await expect(timer).toBeVisible({ timeout: 15_000 })
  return clockSeconds(await timer.innerText())
}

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

async function openMenu(row: Locator) {
  await row.getByRole('button', { name: /^Actions for / }).click()
}

async function openExtendDialog(page: Page) {
  await openMenu(page.locator('tbody tr').first())
  await page.getByRole('menuitem', { name: 'Extend time' }).click()
  return page.getByRole('dialog')
}

test.describe('Extend time via the row menu', () => {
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

  test('AC 9: instructor extends +10; roster shows "+10 min granted", countdown grows, student sees the caption', async ({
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
      const row = page.locator('tbody tr').first()
      const before = await rowClockSeconds(row)
      const dialog = await openExtendDialog(page)
      await expect(dialog.getByRole('radio', { name: '+5 min' })).toBeChecked()
      await dialog.getByRole('radio', { name: '+10 min' }).click()
      await dialog.getByRole('textbox').fill('E2E: late start')
      await dialog.getByRole('button', { name: 'Extend time' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(row).toContainText('+10 min granted', { timeout: 15_000 })
      expect(await rowClockSeconds(row)).toBeGreaterThan(before + 500)
      await page.reload()
      await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
      await expect(page.locator('tbody tr').first()).toContainText('+10 min granted', {
        timeout: 15_000,
      })
      expect(await rowClockSeconds(page.locator('tbody tr').first())).toBeGreaterThan(before + 500)
      await expect(student.getByText('+10 min added by your invigilator')).toBeVisible({
        timeout: 30_000,
      })
    } finally {
      await page.context().close()
      await studentCtx.close()
    }
  })

  test('AC 9: a finished row has no Extend time item', async ({ browser }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId } = await seedSitting({
      status: 'open',
      invigilatorId: userId,
      people: [{ name: 'E2E Ext Finished', entries: [{ state: 'finished_passed' }] }],
    })
    const page = await signInAsInstructor(browser)
    try {
      await page.goto(`/app/invigilation/${sittingId}`)
      await openMenu(page.locator('tbody tr', { hasText: 'E2E Ext Finished' }))
      await expect(page.getByRole('menuitem', { name: 'Add note' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Extend time' })).toHaveCount(0)
      await page.keyboard.press('Escape')
    } finally {
      await page.context().close()
    }
  })

  test('AC 9: a voided attempt row has no Extend time item', async ({ browser }) => {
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
      await endAttemptAs('invigilator', sessionId, 'misconduct', 'E2E: extend voided')
      await page.goto(`/app/invigilation/${sittingId}`)
      await openMenu(page.locator('tbody tr').first())
      await expect(page.getByRole('menuitem', { name: 'Add note' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Extend time' })).toHaveCount(0)
      await page.keyboard.press('Escape')
    } finally {
      await page.context().close()
      await studentCtx.close()
    }
  })

  test('AC 9: an attempt at 25 min extra shows +10 and +15 disabled', async ({ browser }) => {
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
      const { error } = await getAdminClient()
        .from('quiz_sessions')
        .update({ extra_seconds: 1500 })
        .eq('id', sessionId)
      if (error) throw new Error(`extra_seconds: ${error.message}`)
      await page.goto(`/app/invigilation/${sittingId}`)
      const dialog = await openExtendDialog(page)
      await expect(dialog).toContainText('25 min added so far, up to 30 min.')
      await expect(dialog.getByRole('radio', { name: '+5 min' })).toBeEnabled()
      await expect(dialog.getByRole('radio', { name: '+10 min' })).toBeDisabled()
      await expect(dialog.getByRole('radio', { name: '+15 min' })).toBeDisabled()
    } finally {
      await page.context().close()
      await studentCtx.close()
    }
  })
})
