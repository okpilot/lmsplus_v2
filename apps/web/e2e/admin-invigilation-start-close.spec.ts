import { expect, test } from '@playwright/test'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'

test.afterEach(async () => {
  await cleanupE2eExamSittings()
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
    await page.getByRole('button', { name: 'Close sitting' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Close sitting' }).click()
    await expect(page.getByText(/^Closed · /)).toBeVisible()
  })
})
