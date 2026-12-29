/**
 * E2E — #2319: a new version of the privacy notice does not interrupt a running internal exam or
 * practice quiz. The release is simulated: the student's records and cookie go back to the pair
 * before the current one.
 *
 * A waiting student has no running exam, so the notice opens during the wait.
 *
 * Auth: a dedicated student for each student case and a dedicated instructor for the supervision
 * case sign in by hand; the admin user (admin-setup) admits.
 */

import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { confirmTestIdentity, TEST_IDENTITY } from '@repo/db/test-identity'
import { findAuthUserByEmail } from './helpers/auth-users'
import { acceptBeforeUnload } from './helpers/before-unload'
import { endSittingSessions } from './helpers/end-sitting-sessions'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import {
  acceptOnlyPreviousDocuments,
  ensureNoConsentUser,
  removeNoConsentUser,
} from './helpers/no-consent-user'
import { startStudyQuiz } from './helpers/quiz-session'
import {
  readAnsweredQuestionIds,
  resetStudentQuizSessions,
  SESSION_ID_URL,
  sessionIdFromUrl,
} from './helpers/quiz-session-id'
import { admitEntryAsAdmin, seedSittingFor } from './helpers/sitting-code'
import { ensureConsentRecords, getAdminClient } from './helpers/supabase'

test.use({ storageState: { cookies: [], origins: [] } })

const PASSWORD = 'e2e-renewal-password-2026!'
const EXAM_EMAIL = 'e2e-renewal-exam@lmsplus.local'
const QUIZ_EMAIL = 'e2e-renewal-quiz@lmsplus.local'
const WAIT_EMAIL = 'e2e-renewal-wait@lmsplus.local'
const NO_COOKIE_EMAIL = 'e2e-renewal-nocookie@lmsplus.local'
const INVIGILATOR_EMAIL = 'e2e-renewal-invigilator@lmsplus.local'
const WAITING = 'Waiting for your invigilator to admit you. This page updates by itself.'

async function signInStudent(page: Page, email: string): Promise<string> {
  const userId = await ensureNoConsentUser({ email, password: PASSWORD, fullName: 'E2E Renewal' })
  signedIn.add(email)
  await ensureConsentRecords(getAdminClient(), userId)
  await signIn(page, email, /\/app\/dashboard$/)
  return userId
}

async function signIn(page: Page, email: string, landing: RegExp): Promise<void> {
  await page.goto('/')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(landing, { timeout: 15_000 })
}

/**
 * The supervision case has its own instructor: it takes the consent of that account back, which
 * must not happen to the shared one. A run before this one left the account deactivated.
 */
async function ensureOwnInvigilator(): Promise<string> {
  const admin = getAdminClient()
  const org = await admin.from('organizations').select('id').eq('slug', 'egmont-aviation').single()
  if (org.error) throw new Error(`invigilator org: ${org.error.message}`)

  const existing = await findAuthUserByEmail(admin, INVIGILATOR_EMAIL)
  const auth = existing
    ? await admin.auth.admin.updateUserById(existing.id, { password: PASSWORD })
    : await admin.auth.admin.createUser({
        email: INVIGILATOR_EMAIL,
        password: PASSWORD,
        email_confirm: true,
      })
  if (auth.error) throw new Error(`invigilator auth: ${auth.error.message}`)
  const userId = auth.data.user.id

  const row = await admin.from('users').select('id').eq('id', userId).maybeSingle()
  if (row.error) throw new Error(`invigilator lookup: ${row.error.message}`)
  const saved = row.data
    ? await admin.from('users').update({ deleted_at: null }).eq('id', userId)
    : await admin.from('users').insert({
        id: userId,
        organization_id: org.data.id,
        email: INVIGILATOR_EMAIL,
        full_name: 'E2E Renewal Invigilator',
        role: 'instructor',
        ...TEST_IDENTITY,
      })
  if (saved.error) throw new Error(`invigilator save: ${saved.error.message}`)
  await confirmTestIdentity(admin, userId)
  await ensureConsentRecords(admin, userId)
  return userId
}

async function deactivateOwnInvigilator(): Promise<void> {
  const { data, error } = await getAdminClient()
    .from('users')
    .update({ deleted_at: new Date().toISOString() })
    .eq('email', INVIGILATOR_EMAIL)
    .select('id')
  if (error) throw new Error(`invigilator deactivate: ${error.message}`)
  if (data.length === 0) throw new Error('invigilator deactivate: no row')
}

/** Students this test made; only their sessions can be reset. */
const signedIn = new Set<string>()

/** The person has accepted only terms v1.0 with notice v1.0, in the database and in the cookie. */
async function releaseNewNotice(context: BrowserContext, userId: string): Promise<void> {
  await acceptOnlyPreviousDocuments(getAdminClient(), userId)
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
      removeNoConsentUser(WAIT_EMAIL),
      removeNoConsentUser(NO_COOKIE_EMAIL),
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
    await expect(page).toHaveURL(/\/app\/internal-exam$/)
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

  test('without the consent cookie the exam comes first, and the notice after its end', async ({
    page,
    context,
  }) => {
    const userId = await signInStudent(page, NO_COOKIE_EMAIL)
    const { code, sittingId } = await seedSittingFor({
      studentEmail: NO_COOKIE_EMAIL,
      subjectFragment: 'Meteorology',
    })
    await page.goto('/app/internal-exam')
    await expect(page).toHaveURL(/\/app\/internal-exam$/)
    await page.getByTestId('start-button').first().click()
    await page.getByTestId('code-input').fill(code ?? '')
    await page.getByRole('checkbox', { name: /I have read and accept these conditions\./i }).click()
    await page.getByRole('button', { name: 'Start exam' }).click()
    await expect(page).toHaveURL(SESSION_ID_URL, { timeout: 15_000 })
    const sessionUrl = page.url()

    // An open app page loads links in the background; such a load can set the cookie again.
    await page.goto('about:blank')
    await releaseNewNotice(context, userId)
    await context.clearCookies({ name: '__consent_u' })
    await page.goto('/app/dashboard')
    await expect(page).toHaveURL(/\/app\/exam-running$/)
    await page.getByRole('link', { name: 'Return to exam' }).click()
    await expect(page).toHaveURL(sessionUrl)

    await page.goto('about:blank')
    await endSittingSessions(sittingId)
    await context.clearCookies({ name: '__consent_u' })
    await page.goto('/app/dashboard')
    await expect(page).toHaveURL(/\/consent/)
    await expect(page.getByRole('checkbox', { name: /terms of service/i })).toBeVisible()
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

  test('a waiting student reads the new notice, comes back and starts the exam', async ({
    page,
    context,
  }) => {
    const userId = await signInStudent(page, WAIT_EMAIL)
    const { code, entryId } = await seedSittingFor({
      studentEmail: WAIT_EMAIL,
      subjectFragment: 'Meteorology',
      admitted: false,
    })
    await page.goto('/app/internal-exam')
    await expect(page).toHaveURL(/\/app\/internal-exam$/)
    await expect(page.getByText(WAITING)).toBeVisible()

    await releaseNewNotice(context, userId)

    await expect(page).toHaveURL(/\/consent/, { timeout: 25_000 })
    // A new load: a click before the app is ready changes nothing.
    const terms = page.getByRole('checkbox', { name: /terms of service/i })
    await expect(() => terms.check()).toPass({ timeout: 15_000 })
    await page.getByRole('checkbox', { name: /privacy policy/i }).check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page).toHaveURL(/\/app\/internal-exam$/, { timeout: 15_000 })

    await admitEntryAsAdmin(entryId)
    const start = page.getByTestId('start-button').first()
    await expect(start).toBeEnabled({ timeout: 25_000 })
    await start.click()
    await page.getByTestId('code-input').fill(code ?? '')
    await page.getByRole('checkbox', { name: /I have read and accept these conditions\./i }).click()
    await page.getByRole('button', { name: 'Start exam' }).click()
    await expect(page).toHaveURL(SESSION_ID_URL, { timeout: 15_000 })
  })
})

async function candidateIds(sittingId: string): Promise<string[]> {
  const res = await getAdminClient()
    .from('exam_sitting_entries')
    .select('user_id')
    .eq('sitting_id', sittingId)
  if (res.error) throw new Error(`candidate ids: ${res.error.message}`)
  return res.data.map((e) => e.user_id)
}

test.describe('a new privacy notice while staff supervise an exam session', () => {
  test.setTimeout(120_000)

  test.afterEach(async () => {
    const errors: string[] = []
    for (const step of [cleanupE2eExamSittings, deactivateOwnInvigilator]) {
      try {
        await step()
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (errors.length > 0) throw new Error(`clean-up: ${errors.join('; ')}`)
  })

  test('the invigilator admits a candidate, and the notice comes on the next other page', async ({
    page,
    context,
  }) => {
    const userId = await ensureOwnInvigilator()
    const { sittingId } = await seedSitting({
      status: 'open',
      invigilatorId: userId,
      people: [
        { name: 'E2E Renewal Waiting', entries: [{ state: 'live' }] },
        { name: 'E2E Renewal Runner', entries: [{ state: 'running' }] },
      ],
    })
    await page.clock.install()
    await signIn(page, INVIGILATOR_EMAIL, /\/app\/invigilation$/)
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    const waiting = page.getByRole('row').filter({ hasText: 'E2E Renewal Waiting' })
    const runner = page.getByRole('row').filter({ hasText: 'E2E Renewal Runner' })
    const admit = waiting.getByRole('button', {
      name: /ID checked — admit|ID and room checked — admit/,
    })
    await expect(runner).toContainText('Running')
    await expect(admit).toBeVisible()

    await releaseNewNotice(context, userId)
    // The change on screen after the fast-forward proves that one refresh has happened.
    const ended = await getAdminClient()
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString(), score_percentage: 90, passed: true })
      .in('student_id', await candidateIds(sittingId))
      .eq('mode', 'internal_exam')
      .is('ended_at', null)
      .select('id')
    expect(ended.error).toBeNull()
    expect(ended.data).toHaveLength(1)
    await page.clock.fastForward(11_000)
    await expect(runner).toContainText('Finished', { timeout: 15_000 })

    await admit.click()
    await expect(waiting).toContainText('Admitted')
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    const stored = await getAdminClient()
      .from('exam_sitting_entries')
      .select('id')
      .eq('sitting_id', sittingId)
      .not('admitted_at', 'is', null)
    expect(stored.error).toBeNull()
    expect(stored.data).toHaveLength(1)

    // A new load of the page passes too.
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    await expect(waiting).toContainText('Admitted')

    await page.goto('/app/invigilation')
    await expect(page).toHaveURL(/\/consent/)
  })
})
