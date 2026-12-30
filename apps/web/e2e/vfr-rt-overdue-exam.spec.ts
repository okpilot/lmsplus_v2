/**
 * E2E — #1403: a VFR RT exam left open after its time ends when the student opens the Quiz page.
 * The notice there opens the VFR RT report.
 *
 * Seeds an RT pool + enabled RT exam_config like vfr-rt-exam.spec.ts. Signs in per test:
 * settings.spec.ts resets this student's password, which revokes the saved session.
 */

import { expect, test } from '@playwright/test'
import {
  resetStudentQuizSessions,
  SESSION_ID_URL,
  sessionIdFromUrl,
  setSessionStartedAt,
} from './helpers/quiz-session-id'
import { selectMode } from './helpers/subject-trigger'
import { getAdminClient, TEST_EMAIL, TEST_PASSWORD } from './helpers/supabase'
import { getEgmontOrgId } from './redteam/helpers/seed-core'
import { cleanupVfrRtPool, seedVfrRtPool, type VfrRtPool } from './redteam/helpers/seed-vfr-rt-pool'

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 1000 } })

test.describe('overdue VFR RT mock exam', () => {
  test.setTimeout(120_000)

  let pool: VfrRtPool
  let orgId: string

  test.beforeAll(async () => {
    const admin = getAdminClient()
    orgId = await getEgmontOrgId(admin)
    const { data, error } = await admin.from('users').select('id').eq('email', TEST_EMAIL).single()
    if (error || !data) throw new Error(`beforeAll student lookup: ${error?.message}`)
    pool = await seedVfrRtPool({ admin, orgId, adminUserId: data.id })
  })

  test.beforeEach(async ({ page }) => {
    await resetStudentQuizSessions(TEST_EMAIL)
    await page.goto('/')
    await page.getByLabel('Email address').fill(TEST_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL('**/app/dashboard', { timeout: 15_000 })
  })

  test.afterAll(async () => {
    const errors: string[] = []
    try {
      await resetStudentQuizSessions(TEST_EMAIL)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await cleanupVfrRtPool({ admin: getAdminClient(), orgId, pool })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  test('tells the student on the Quiz page that the exam expired and opens its report', async ({
    page,
  }) => {
    await page.goto('/app/vfr-rt')
    await selectMode(page, 'Practice Exam')
    await page.getByRole('button', { name: 'Start VFR RT Mock Exam' }).click()
    await page.waitForURL(SESSION_ID_URL, { timeout: 20_000 })
    await expect(page.getByText(/Question \d/).first()).toBeVisible({ timeout: 15_000 })
    const sessionId = sessionIdFromUrl(page.url())
    await setSessionStartedAt({
      sessionId,
      startedAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    })

    await page.goto('/app/quiz')
    await expect(page.getByText('Exam expired', { exact: true })).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'View Results' }).click()

    await expect(page).toHaveURL(new RegExp(`/app/vfr-rt/report\\?session=${sessionId}$`), {
      timeout: 30_000,
    })
    await expect(page.getByRole('heading', { name: 'VFR RT Mock Exam Results' })).toBeVisible({
      timeout: 15_000,
    })
  })
})
