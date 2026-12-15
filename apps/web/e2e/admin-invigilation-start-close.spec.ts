import { expect, test } from '@playwright/test'
import { endSittingSessions } from './helpers/end-sitting-sessions'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import { getAdminClient } from './helpers/supabase'

const DAY_MS = 86_400_000

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

test.beforeAll(async () => {
  await ensureInstructorTestUser()
})

test.describe('Admin start and close from the invigilation page', () => {
  test.use({ storageState: 'e2e/.auth/admin.json' })

  test('admin starts then closes any org sitting', async ({ page }) => {
    const { sittingId } = await seedSitting({
      status: 'scheduled',
      people: [{ name: 'E2E StartClose Admin', entries: [] }],
    })
    await page.goto(`/app/invigilation/${sittingId}`)
    await page.getByRole('button', { name: 'Start sitting' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Start sitting' }).click()
    await expect(page.getByText(/^Open · /)).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    await page.reload()
    await expect(page.getByText(/^Open · /)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close sitting' })).toBeVisible()
    await page.getByRole('button', { name: 'Close sitting' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Close sitting' }).click()
    await expect(page.getByText(/^Closed · /)).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    await page.reload()
    await expect(page.getByText(/^Closed · /)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start sitting' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Close sitting' })).toHaveCount(0)
  })
})

test.describe('Invigilator start and close', () => {
  test('instructor starts own scheduled sitting from the header', async ({ browser }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId } = await seedSitting({
      status: 'scheduled',
      invigilatorId: userId,
      people: [{ name: 'E2E StartClose A', entries: [] }],
    })
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    await page.getByRole('button', { name: 'Start sitting' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Start sitting' }).click()
    await expect(page.getByRole('button', { name: 'Close sitting' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start sitting' })).toHaveCount(0)
    await expect(page.getByText(/^Open · /)).toBeVisible()
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    await expect(page.getByText(/^Open · /)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close sitting' })).toBeVisible()
    await page.context().close()
  })

  test('close dialog states the unstarted count; cancel keeps open; confirm closes', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId } = await seedSitting({
      status: 'open',
      invigilatorId: userId,
      people: [
        { name: 'E2E StartClose Runner', entries: [{ state: 'running' }] },
        { name: 'E2E StartClose Waiting', entries: [{ state: 'live' }, { state: 'live' }] },
      ],
    })
    await endSittingSessions(sittingId)
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await page.getByRole('button', { name: 'Close sitting' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(
      '2 exams have not started: they will be marked absent. 2 unstarted codes will be voided.',
    )
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByText(/^Open · /)).toBeVisible()
    await page.getByRole('button', { name: 'Close sitting' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Close sitting' }).click()
    await expect(page.getByText(/^Closed · /)).toBeVisible()
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    await expect(page.getByText(/^Closed · /)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close sitting' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Start sitting' })).toHaveCount(0)
    await expect(page.locator('tbody tr', { hasText: 'E2E StartClose Runner' })).toBeVisible()
    await page.context().close()
  })

  test('a sitting scheduled for tomorrow has Start disabled with the unlock caption', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId } = await seedSitting({
      status: 'scheduled',
      invigilatorId: userId,
      people: [{ name: 'E2E StartClose Tomorrow', entries: [] }],
    })
    const { error } = await getAdminClient()
      .from('exam_sittings')
      .update({ scheduled_at: new Date(Date.now() + DAY_MS).toISOString() })
      .eq('id', sittingId)
    expect(error).toBeNull()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page.getByRole('button', { name: 'Start sitting' })).toBeDisabled()
    await expect(page.getByText('Can start on its UTC day.')).toBeVisible()
    await page.context().close()
  })

  test('an instructor who is not the invigilator sees not-found and no buttons', async ({
    browser,
  }) => {
    const { sittingId } = await seedSitting({
      status: 'open',
      people: [{ name: 'E2E StartClose Other', entries: [] }],
    })
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.getByRole('button', { name: /sitting$/ })).toHaveCount(0)
    await page.context().close()
  })
})
