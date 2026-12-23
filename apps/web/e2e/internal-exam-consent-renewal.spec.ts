/**
 * E2E — #2319: a new version of the privacy notice does not interrupt a running internal exam or
 * practice quiz. The release is simulated: the student's records and cookie go back to the pair
 * before the current one.
 *
 * Auth: a dedicated student for each case signs in by hand; the admin user (admin-setup) admits.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { acceptBeforeUnload } from './helpers/before-unload'
import { endSittingSessions } from './helpers/end-sitting-sessions'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { ensureNoConsentUser, removeNoConsentUser } from './helpers/no-consent-user'
import { startStudyQuiz } from './helpers/quiz-session'
import {
  readAnsweredQuestionIds,
  resetStudentQuizSessions,
  SESSION_ID_URL,
  sessionIdFromUrl,
} from './helpers/quiz-session-id'
import { seedSittingFor } from './helpers/sitting-code'
import { ensureConsentRecords, getAdminClient } from './helpers/supabase'

test.use({ storageState: { cookies: [], origins: [] } })

const PASSWORD = 'e2e-renewal-password-2026!'
const EXAM_EMAIL = 'e2e-renewal-exam@lmsplus.local'
const QUIZ_EMAIL = 'e2e-renewal-quiz@lmsplus.local'

async function signInStudent(page: Page, email: string): Promise<string> {
  const userId = await ensureNoConsentUser({ email, password: PASSWORD, fullName: 'E2E Renewal' })
  signedIn.add(email)
  await ensureConsentRecords(getAdminClient(), userId)
  await page.goto('/')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/app\/dashboard$/, { timeout: 15_000 })
  return userId
}

/** Students this test made; only their sessions can be reset. */
const signedIn = new Set<string>()

/** The student has accepted only terms v1.0 with notice v1.0, in the database and in the cookie. */
async function releaseNewNotice(context: BrowserContext, userId: string): Promise<void> {
  const admin = getAdminClient()
  const removed = await admin.from('user_consents').delete().eq('user_id', userId).select('id')
  if (removed.error) throw new Error(`release delete: ${removed.error.message}`)
  const inserted = await admin.from('user_consents').insert(
    ['terms_of_service', 'privacy_policy'].map((document_type) => ({
      user_id: userId,
      document_type,
      document_version: 'v1.0',
      accepted: true,
    })),
  )
  if (inserted.error) throw new Error(`release insert: ${inserted.error.message}`)
  await context.addCookies([
    {
      name: '__consent_u',
      value: encodeURIComponent(`v1.0:v1.0:${userId}`),
      url: 'http://localhost:3000',
    },
  ])
}

async function confirmFirstOption(page: Page): Promise<void> {
  const option = page.locator('button[data-testid^="option-"]').first()
  await option.click()
  await page.getByRole('button', { name: 'Confirm Answer' }).click()
  await expect(option).toBeDisabled()
}

async function resetStudents(): Promise<void> {
  const errors: string[] = []
  const steps = [
    ...[...signedIn].map((email) => () => resetStudentQuizSessions(email)),
    () => cleanupE2eExamSittings(),
  ]
  for (const step of steps) {
    try {
      await step()
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  signedIn.clear()
  if (errors.length > 0) throw new Error(`reset: ${errors.join('; ')}`)
}

test.describe('a new privacy notice during a running session', () => {
  test.setTimeout(120_000)

  test.beforeEach(({ page }) => {
    acceptBeforeUnload(page)
  })

  test.afterEach(async () => {
    await resetStudents()
  })

  test.afterAll(async () => {
    const results = await Promise.allSettled([
      removeNoConsentUser(EXAM_EMAIL),
      removeNoConsentUser(QUIZ_EMAIL),
    ])
    const failed = results.filter((r) => r.status === 'rejected')
    if (failed.length > 0) throw new Error(failed.map((r) => String(r.reason)).join('; '))
  })

  test('the internal exam goes on, and the notice comes after its end', async ({
    page,
    context,
  }) => {
    const userId = await signInStudent(page, EXAM_EMAIL)
    const { code, sittingId } = await seedSittingFor({
      studentEmail: EXAM_EMAIL,
      subjectFragment: 'Meteorology',
    })
    await page.goto('/app/internal-exam')
    await page.getByTestId('start-button').first().click()
    await page.getByTestId('code-input').fill(code ?? '')
    await page.getByRole('checkbox', { name: /I have read and accept these conditions\./i }).click()
    await page.getByRole('button', { name: 'Start exam' }).click()
    await expect(page).toHaveURL(SESSION_ID_URL, { timeout: 15_000 })
    const sessionUrl = page.url()
    const sessionId = sessionIdFromUrl(sessionUrl)

    await releaseNewNotice(context, userId)
    const statusRequest = await page.waitForRequest(
      (request) => request.url().includes('/api/internal-exam/session-status'),
      { timeout: 20_000 },
    )
    expect((await statusRequest.response())?.status()).toBe(200)

    await confirmFirstOption(page)
    await expect
      .poll(async () => (await readAnsweredQuestionIds(sessionId)).length, { timeout: 10_000 })
      .toBe(1)
    await page.reload()
    await expect(page).toHaveURL(sessionUrl)
    await page.getByRole('button', { name: 'Next ›' }).click()
    await confirmFirstOption(page)
    await expect
      .poll(async () => (await readAnsweredQuestionIds(sessionId)).length, { timeout: 10_000 })
      .toBe(2)

    await page.goto('/app/dashboard')
    await expect(page).toHaveURL(/\/app\/exam-running$/)
    await page.getByRole('link', { name: 'Return to exam' }).click()
    await expect(page).toHaveURL(sessionUrl)
    await expect(page.getByText(/Question \d/)).toBeVisible()

    await endSittingSessions(sittingId)
    await page.goto('/app/dashboard')
    await expect(page).toHaveURL(/\/consent/)
  })

  test('a practice quiz stays open on reload while the identity step waits', async ({
    page,
    context,
  }) => {
    const userId = await signInStudent(page, QUIZ_EMAIL)
    await startStudyQuiz(page)
    const sessionUrl = page.url()

    await releaseNewNotice(context, userId)
    const cleared = await getAdminClient()
      .from('users')
      .update({ date_of_birth: null, date_of_birth_confirmed_at: null })
      .eq('id', userId)
      .select('id')
    expect(cleared.data).toHaveLength(1)
    await page.reload()

    await expect(page).toHaveURL(sessionUrl)
    await expect(page.getByText(/Question 1 of \d+/)).toBeVisible()
  })
})
