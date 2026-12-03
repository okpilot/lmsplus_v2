/**
 * E2E spec — the student runner polls /api/internal-exam/session-status (#1778, plan s3-18-plan.md).
 *
 * 18: stored extra_seconds shows "+N min added by your invigilator" within 20 s, no navigation.
 * 19: an invigilator end moves the student to the report within 20 s, no console error.
 * 20: unauthenticated GET -> 401 no-store.
 * 25: an extension inside the 30 s grace closes the finish dialog and resumes the clock.
 *
 * Student context: e2e/.auth/internal-exam-student.json. Sitting invigilator: the instructor test user.
 * Hermeticity: `cleanupE2eExamSittings` sweeps the sitting, code and session.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { endAttemptAs } from './helpers/ended-attempt'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import {
  readAnsweredQuestionIds,
  SESSION_ID_URL,
  sessionIdFromUrl,
  setSessionStartedAt,
} from './helpers/quiz-session-id'
import { seedSittingFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  getAdminClient,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'
import { skipNearUtcRollover } from './helpers/utc-rollover'

test.use({ storageState: 'e2e/.auth/admin.json' })

const CLOCK = /^(?:(\d+):)?(\d{2}):(\d{2})$/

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

async function setSession(sessionId: string, patch: Record<string, number>) {
  const { data, error } = await getAdminClient()
    .from('quiz_sessions')
    .update(patch)
    .eq('id', sessionId)
    .select('id')
  if (error) throw new Error(`setSession: ${error.message}`)
  if (!data?.length) throw new Error(`setSession: no row ${sessionId}`)
}

async function seedAndStart(browser: import('@playwright/test').Browser) {
  const { userId } = await ensureInstructorTestUser()
  const { code } = await seedSittingFor({
    studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
    subjectFragment: 'Meteorology',
    invigilatorId: userId,
  })
  if (code === null) throw new Error('seed returned no code')
  const context = await browser.newContext({
    storageState: 'e2e/.auth/internal-exam-student.json',
    viewport: { width: 1280, height: 900 },
  })
  const page = await startExam(context, code)
  return { context, page, sessionId: sessionIdFromUrl(page.url()) }
}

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

test.describe('internal exam — session status poll', () => {
  test.setTimeout(120_000)

  // AC 18
  test('shows "+5 min added by your invigilator" within 20 s of an extension, with no navigation', async ({
    browser,
  }) => {
    const { context, page, sessionId } = await seedAndStart(browser)
    try {
      await expect(page.getByText(/added by your invigilator/)).toHaveCount(0)
      await page.evaluate(() => {
        ;(window as unknown as { __marker: string }).__marker = 'alive'
      })
      await setSession(sessionId, { extra_seconds: 300 })
      await expect(page.getByText('+5 min added by your invigilator')).toBeVisible({
        timeout: 20_000,
      })
      expect(await page.evaluate(() => (window as unknown as { __marker?: string }).__marker)).toBe(
        'alive',
      )
      await page.reload()
      await expect(page.getByText('+5 min added by your invigilator')).toBeVisible()
      const clock = page.locator('span.tabular-nums').filter({ hasText: CLOCK }).first()
      await expect(clock).not.toHaveText('00:00')
    } finally {
      await context.close()
    }
  })

  // AC 19
  test('lands on the report within 20 s when the invigilator ends the attempt, with no console error', async ({
    browser,
  }) => {
    const { context, page, sessionId } = await seedAndStart(browser)
    const errors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    try {
      await endAttemptAs('invigilator', sessionId, 'technical', 'e2e session status')
      await expect(page).toHaveURL(new RegExp(`/app/internal-exam/report\\?session=${sessionId}`), {
        timeout: 20_000,
      })
      expect(errors).toEqual([])
    } finally {
      await context.close()
    }
  })

  // AC 20
  test('answers an unauthenticated GET with 401 and Cache-Control private, no-store', async ({
    playwright,
    baseURL,
  }) => {
    const anon = await playwright.request.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    })
    try {
      const res = await anon.get(
        '/api/internal-exam/session-status?sessionId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      )
      expect(res.status()).toBe(401)
      expect(res.headers()['cache-control']).toBe('private, no-store')
    } finally {
      await anon.dispose()
    }
  })

  // AC 25
  test('closes the finish dialog and resumes the clock when an extension lands inside the grace window', async ({
    browser,
  }) => {
    const { context, page, sessionId } = await seedAndStart(browser)
    try {
      await setSession(sessionId, { time_limit_seconds: 5 })
      await setSessionStartedAt({
        sessionId,
        startedAt: new Date(Date.now() - 8_000).toISOString(),
      })
      await page.reload()
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 15_000 })

      await setSession(sessionId, { extra_seconds: 300 })
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 20_000 })
      await expect(page.getByText('+5 min added by your invigilator')).toBeVisible()
      const clock = page.locator('span.tabular-nums').filter({ hasText: CLOCK }).first()
      await expect(clock).not.toHaveText('00:00')

      await page.locator('button[data-testid^="option-"]').first().click()
      await page.getByRole('button', { name: 'Confirm Answer' }).click()
      await expect
        .poll(async () => (await readAnsweredQuestionIds(sessionId)).length, { timeout: 15_000 })
        .toBe(1)
    } finally {
      await context.close()
    }
  })
})
