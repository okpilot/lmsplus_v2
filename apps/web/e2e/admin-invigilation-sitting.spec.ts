import { expect, test } from '@playwright/test'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

test.describe('Instructor invigilation shell', () => {
  test.beforeAll(async () => {
    await ensureInstructorTestUser()
  })

  test('seeded sitting appears on the instructor list and opens its shell with counts', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId } = await seedSitting({
      status: 'open',
      invigilatorId: userId,
      people: [{ name: 'E2E Invig Candidate', entries: [] }],
    })
    const page = await signInAsInstructor(browser)
    await page.locator(`a[href="/app/invigilation/${sittingId}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    for (const label of ['Candidates', 'Not started', 'Running', 'Finished']) {
      await expect(page.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(page.getByText('Candidates', { exact: true }).locator('..')).toContainText('1')
    await page.context().close()
  })
})
