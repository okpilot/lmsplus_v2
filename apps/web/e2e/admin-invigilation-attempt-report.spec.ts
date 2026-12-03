import { expect, test } from '@playwright/test'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import { getAdminClient } from './helpers/supabase'

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

async function seedFinishedAndRunning(invigilatorId?: string) {
  const seeded = await seedSitting({
    status: 'open',
    ...(invigilatorId ? { invigilatorId } : {}),
    people: [
      { name: 'E2E Report Done', entries: [{ state: 'finished_passed' }] },
      { name: 'E2E Report Running', entries: [{ state: 'running' }] },
    ],
  })
  const done = seeded.people.find((p) => p.name === 'E2E Report Done')
  const { data, error } = await getAdminClient()
    .from('quiz_sessions')
    .select('id')
    .eq('student_id', done?.userId ?? '')
    .eq('mode', 'internal_exam')
    .not('ended_at', 'is', null)
    .single()
  expect(error).toBeNull()
  return { sittingId: seeded.sittingId, sessionId: data?.id ?? '' }
}

test.describe('Invigilator attempt report (#1924)', () => {
  test.setTimeout(120_000)

  test('an invigilating instructor opens a finished candidate report while another candidate is still running', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId, sessionId } = await seedFinishedAndRunning(userId)
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)

    const running = page.locator('tbody tr').filter({ hasText: 'E2E Report Running' })
    await running.getByRole('button', { name: /^(Show|Hide) details for / }).click()
    await expect(page.getByRole('link', { name: 'View report' })).toHaveCount(0)

    const done = page.locator('tbody tr').filter({ hasText: 'E2E Report Done' })
    await done.getByRole('button', { name: /^(Show|Hide) details for / }).click()
    await page.getByRole('link', { name: 'View report' }).click()

    await expect(page).toHaveURL(
      new RegExp(`/app/invigilation/${sittingId}/report\\?session=${sessionId}`),
      { timeout: 20_000 },
    )
    await expect(page.getByText('E2E Report Done').first()).toBeVisible()
    await expect(page.getByText('Passed').first()).toBeVisible()
    await page.reload()
    await expect(page).toHaveURL(
      new RegExp(`/app/invigilation/${sittingId}/report\\?session=${sessionId}`),
    )
    await expect(page.getByText('E2E Report Done').first()).toBeVisible()
    await page.context().close()
  })

  test('an invigilator opens a voided attempt report with Voided, no score and the no-answers line', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId, sessionId } = await seedFinishedAndRunning(userId)
    const admin = getAdminClient()
    const upd = await admin
      .from('quiz_sessions')
      .update({
        voided_at: new Date().toISOString(),
        score_percentage: null,
        passed: null,
      })
      .eq('id', sessionId)
    expect(upd.error).toBeNull()

    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}/report?session=${sessionId}`)
    await expect(page.getByText('Voided').first()).toBeVisible()
    await expect(page.getByText(/\d+%/)).toHaveCount(0)
    await expect(page.getByText('Voided. No graded answers to show.')).toBeVisible()
    await expect(page.getByText('Question Breakdown')).toHaveCount(0)
    await page.context().close()
  })

  test('an instructor who does not invigilate the sitting sees not-found on the report URL', async ({
    browser,
  }) => {
    await ensureInstructorTestUser()
    const { sittingId, sessionId } = await seedFinishedAndRunning()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}/report?session=${sessionId}`)
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.getByText('E2E Report Done')).toHaveCount(0)
    await page.context().close()
  })

  test.describe('as admin', () => {
    test.use({ storageState: 'e2e/.auth/admin.json' })

    test('an admin opens the report of a finished candidate from the roster link', async ({
      page,
    }) => {
      const { sittingId, sessionId } = await seedFinishedAndRunning()
      await page.goto(`/app/invigilation/${sittingId}`)
      await page
        .locator('tbody tr')
        .filter({ hasText: 'E2E Report Done' })
        .getByRole('button', { name: /^(Show|Hide) details for / })
        .click()
      await page.getByRole('link', { name: 'View report' }).click()
      await expect(page).toHaveURL(
        new RegExp(`/app/invigilation/${sittingId}/report\\?session=${sessionId}`),
      )
      await expect(page.getByText('E2E Report Done').first()).toBeVisible()
    })
  })
})
