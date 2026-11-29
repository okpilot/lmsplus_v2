/**
 * E2E — student declaration + briefing in the code-entry dialog (#1778 PR 3.10).
 *
 * Student context: e2e/.auth/internal-exam-student.json. Seeds sittings, hence the admin-* name.
 * The dialog is asserted against the exam_configs row `seedSittingFor` returns.
 */

import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import {
  resetStudentQuizSessions,
  SESSION_ID_URL,
  sessionIdFromUrl,
} from './helpers/quiz-session-id'
import { insertLegacyCodeFor, seedSittingFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  getAdminClient,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'
import { skipNearUtcRollover } from './helpers/utc-rollover'

const SUBJECT = 'Meteorology'
const CHECKBOX_NAME = /I have read and accept these conditions\./i
const REM = 16

function expectedTimeLimit(seconds: number): string {
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (rest !== 0) return `${minutes} min ${rest} s`
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}

async function resetAll(): Promise<void> {
  const errors: string[] = []
  const steps = [
    async () => cleanupInternalExamStudentActiveSessions(await signInAsAdmin()),
    () => resetStudentQuizSessions(INTERNAL_EXAM_STUDENT_EMAIL),
    () => cleanupE2eExamSittings(),
  ]
  for (const step of steps) {
    try {
      await step()
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  if (errors.length > 0) throw new Error(errors.join('; '))
}

const openContexts: BrowserContext[] = []

async function openDialog(browser: Browser, width: number, height: number): Promise<Page> {
  const context = await browser.newContext({
    storageState: 'e2e/.auth/internal-exam-student.json',
    viewport: { width, height },
  })
  openContexts.push(context)
  const page = await context.newPage()
  await page.goto('/app/internal-exam')
  await page.getByTestId('start-button').first().click()
  await expect(page.getByTestId('code-entry-form')).toBeVisible()
  return page
}

test.beforeEach(async () => {
  skipNearUtcRollover()
  await resetAll()
})

test.afterEach(async () => {
  const errors: string[] = []
  const closed = await Promise.allSettled(openContexts.splice(0).map((context) => context.close()))
  for (const r of closed) {
    if (r.status === 'rejected') {
      errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason))
    }
  }
  try {
    await resetAll()
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e))
  }
  if (errors.length > 0) throw new Error(errors.join('; '))
})

test.describe('internal exam declaration', () => {
  test.setTimeout(120_000)

  for (const [mode, version] of [
    ['remote', 'remote-v1'],
    ['in_person', 'in-person-v1'],
  ] as const) {
    test(`${mode}: ticking the declaration starts the exam and stores ${version}`, async ({
      browser,
    }) => {
      const { code } = await seedSittingFor({
        studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
        subjectFragment: SUBJECT,
        mode,
      })
      if (code === null) throw new Error('seed returned no code')
      const page = await openDialog(browser, 1280, 900)
      await page.getByTestId('code-input').fill(code)
      const start = page.getByRole('button', { name: 'Start exam' })
      await expect(start).toBeDisabled()
      await page.getByRole('checkbox', { name: CHECKBOX_NAME }).click()
      await expect(start).toBeEnabled()
      await start.click()
      await expect(page).toHaveURL(SESSION_ID_URL)
      const { data, error } = await getAdminClient()
        .from('quiz_sessions')
        .select('declaration_version, declaration_accepted_at')
        .eq('id', sessionIdFromUrl(page.url()))
        .single()
      expect(error).toBeNull()
      expect(data?.declaration_version).toBe(version)
      expect(data?.declaration_accepted_at).not.toBeNull()
    })
  }

  test('reload closes the dialog and discards the ticked declaration', async ({ browser }) => {
    const { code } = await seedSittingFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT,
      mode: 'remote',
    })
    if (code === null) throw new Error('seed returned no code')
    const page = await openDialog(browser, 1280, 900)
    await page.getByTestId('code-input').fill(code)
    await page.getByRole('checkbox', { name: CHECKBOX_NAME }).click()
    await page.reload()
    await expect(page.getByTestId('code-entry-form')).toHaveCount(0)
    await expect(page.getByTestId('start-button').first()).toBeVisible()
    await page.getByTestId('start-button').first().click()
    await expect(page.getByTestId('code-entry-form')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: CHECKBOX_NAME })).not.toBeChecked()
    const start = page.getByRole('button', { name: 'Start exam' })
    await expect(start).toBeDisabled()
    await page.getByTestId('code-input').fill(code)
    await page.getByRole('checkbox', { name: CHECKBOX_NAME }).click()
    await start.click()
    await expect(page).toHaveURL(SESSION_ID_URL)
    const { data, error } = await getAdminClient()
      .from('quiz_sessions')
      .select('declaration_version')
      .eq('id', sessionIdFromUrl(page.url()))
      .single()
    expect(error).toBeNull()
    expect(data?.declaration_version).toBe('remote-v1')
  })

  test('briefing shows the values of the enabled exam_configs row', async ({ browser }) => {
    const { examConfig } = await seedSittingFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT,
    })
    const page = await openDialog(browser, 1280, 900)
    const dialog = page.locator('[data-slot="dialog-content"]')
    await expect(dialog.getByText(`${examConfig.total_questions}`, { exact: true })).toBeVisible()
    await expect(
      dialog.getByText(expectedTimeLimit(examConfig.time_limit_seconds), { exact: true }),
    ).toBeVisible()
    await expect(dialog.getByText(`${examConfig.pass_mark}%`, { exact: true })).toBeVisible()
  })

  for (const [width, height] of [
    [1280, 900],
    [800, 900],
    [800, 500],
  ] as const) {
    test(`layout fits at ${width}x${height}`, async ({ browser }) => {
      await seedSittingFor({ studentEmail: INTERNAL_EXAM_STUDENT_EMAIL, subjectFragment: SUBJECT })
      const page = await openDialog(browser, width, height)
      const dialog = page.locator('[data-slot="dialog-content"]')
      const body = dialog.locator('.overflow-y-auto').first()
      const overflow = (el: Element) => el.scrollWidth <= el.clientWidth
      expect(await dialog.evaluate(overflow)).toBe(true)
      expect(await body.evaluate(overflow)).toBe(true)

      const label = dialog.getByText('Permitted materials', { exact: true })
      const lineHeight = await label.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el).lineHeight),
      )
      const labelBox = await label.boundingBox()
      expect(labelBox?.height ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(lineHeight * 1.5)

      const box = await dialog.boundingBox()
      expect(box?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(42 * REM)
      expect(box?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(width - 2 * REM)

      expect(await body.evaluate((el) => el.scrollTop)).toBe(0)
      await expect(dialog.getByText('I am the person named on this account.')).toBeInViewport()
      await expect(page.getByTestId('code-input')).toBeFocused()

      await body.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      const startBox = await page.getByRole('button', { name: 'Start exam' }).boundingBox()
      expect(
        (startBox?.y ?? Number.POSITIVE_INFINITY) + (startBox?.height ?? 0),
      ).toBeLessThanOrEqual(height)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
    })
  }

  test('legacy row dialog keeps the default width and shows no briefing or checkbox', async ({
    browser,
  }) => {
    await insertLegacyCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT,
    })
    const page = await openDialog(browser, 1280, 900)
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    await expect(page.getByText('Permitted materials')).toHaveCount(0)
    const box = await page.locator('[data-slot="dialog-content"]').boundingBox()
    expect(box?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(42 * REM)
  })
})
