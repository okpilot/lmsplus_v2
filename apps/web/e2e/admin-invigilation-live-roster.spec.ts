import { expect, test } from '@playwright/test'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import { getAdminClient } from './helpers/supabase'

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

async function seedRoster() {
  return seedSitting({
    status: 'open',
    people: [
      { name: 'E2E Roster NoCode', entries: [{ state: 'no_code' }] },
      { name: 'E2E Roster Live', entries: [{ state: 'live' }] },
      { name: 'E2E Roster Running', entries: [{ state: 'running' }] },
    ],
  })
}

test.describe('Live roster', () => {
  test.use({ storageState: 'e2e/.auth/admin.json' })

  test('shows one row per entry with its status, a countdown and last activity', async ({
    page,
  }) => {
    const { sittingId } = await seedRoster()
    await page.goto(`/app/invigilation/${sittingId}`)
    const rows = page.locator('tbody tr')
    await expect(rows).toHaveCount(3)
    await expect(rows.filter({ hasText: 'E2E Roster NoCode' })).toContainText('No code')
    await expect(rows.filter({ hasText: 'E2E Roster Live' })).toContainText('Ready')
    const running = rows.filter({ hasText: 'E2E Roster Running' })
    await expect(running).toContainText('Running')
    await expect(running).toContainText(/\d+:\d{2}/)
    await running.getByRole('button', { name: /^(Show|Hide) details for / }).click()
    await expect(page.getByText(/Last activity \(UTC\):/)).toBeVisible()
  })

  test('shows an admin the code and a manage link on the open roster (#1916)', async ({ page }) => {
    const { sittingId } = await seedRoster()
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page.getByRole('link', { name: 'Manage in sitting admin' })).toHaveAttribute(
      'href',
      `/app/admin/internal-exams/sittings/${sittingId}`,
    )
    const live = page.locator('tbody tr').filter({ hasText: 'E2E Roster Live' })
    await live.getByRole('button', { name: /^(Show|Hide) details for / }).click()
    await expect(page.getByText('Code:')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Copy code for / })).toBeVisible()
    await page.reload()
    await expect(page).toHaveURL(`/app/invigilation/${sittingId}`)
    await expect(page.locator('tbody tr')).toHaveCount(3)
    await page
      .locator('tbody tr')
      .filter({ hasText: 'E2E Roster Live' })
      .getByRole('button', { name: /^(Show|Hide) details for / })
      .click()
    await expect(page.getByRole('button', { name: /^Copy code for / })).toBeVisible()
    await page.getByRole('link', { name: 'Manage in sitting admin' }).click()
    await expect(page).toHaveURL(`/app/admin/internal-exams/sittings/${sittingId}`)
  })

  test('updates a finished attempt after the 10 s poll without navigating and keeps rows expanded', async ({
    page,
  }) => {
    await page.clock.install()
    const { sittingId, people } = await seedRoster()
    const runner = people.find((p) => p.name === 'E2E Roster Running')
    await page.goto(`/app/invigilation/${sittingId}`)
    const row = page.locator('tbody tr').filter({ hasText: 'E2E Roster Running' })
    await row.getByRole('button', { name: /^(Show|Hide) details for / }).click()
    await expect(row.getByRole('button', { name: /^(Show|Hide) details for / })).toHaveAttribute(
      'aria-expanded',
      'true',
    )

    const { error } = await getAdminClient()
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString(), score_percentage: 90, passed: true })
      .eq('student_id', runner?.userId ?? '')
      .eq('mode', 'internal_exam')
      .is('ended_at', null)
    expect(error).toBeNull()

    await page.clock.fastForward(10_000)
    const after = page.locator('tbody tr').filter({ hasText: 'E2E Roster Running' })
    await expect(after).toContainText('Finished')
    await expect(after).toContainText('Passed')
    await expect(after.getByRole('button', { name: /^(Show|Hide) details for / })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
  })

  test('reload mid-flow keeps the roster and the live status of every entry', async ({ page }) => {
    const { sittingId, people } = await seedRoster()
    const runner = people.find((p) => p.name === 'E2E Roster Running')
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page.locator('tbody tr')).toHaveCount(3)

    const { error } = await getAdminClient()
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString(), score_percentage: 90, passed: true })
      .eq('student_id', runner?.userId ?? '')
      .eq('mode', 'internal_exam')
      .is('ended_at', null)
    expect(error).toBeNull()

    await page.reload()
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    const rows = page.locator('tbody tr')
    await expect(rows).toHaveCount(3)
    await expect(rows.filter({ hasText: 'E2E Roster Running' })).toContainText('Finished')
    await expect(rows.filter({ hasText: 'E2E Roster NoCode' })).toContainText('No code')
  })

  test('an instructor who is not the invigilator gets the not-found page', async ({ browser }) => {
    await ensureInstructorTestUser()
    const { sittingId } = await seedRoster()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({
      timeout: 10_000,
    })
    await page.context().close()
  })
})
