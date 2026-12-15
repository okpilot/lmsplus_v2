import { expect, test } from '@playwright/test'
import { endSittingSessions } from './helpers/end-sitting-sessions'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'

test.use({ storageState: 'e2e/.auth/admin.json' })

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

test.describe('Close is blocked while an exam runs', () => {
  test('a running exam disables Close with the reason; once finished the reminder shows and Close works', async ({
    page,
  }) => {
    const { sittingId } = await seedSitting({
      status: 'open',
      people: [
        { name: 'E2E CloseGuard Runner', entries: [{ state: 'running' }] },
        { name: 'E2E CloseGuard Waiting', entries: [{ state: 'live' }, { state: 'live' }] },
      ],
    })
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page.getByRole('button', { name: 'Close sitting' })).toBeDisabled()
    await expect(page.getByText('1 student is still writing.')).toBeVisible()
    await expect(page.getByText('All started exams are finished. Close the sitting?')).toHaveCount(
      0,
    )

    await endSittingSessions(sittingId)
    await page.reload()
    await expect(page.getByText('All started exams are finished. Close the sitting?')).toBeVisible()
    await expect(page.getByText('2 codes are not used yet.')).toBeVisible()
    await expect(page.getByText(/still writing/)).toHaveCount(0)
    await page.getByRole('button', { name: 'Close sitting' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Close sitting' }).click()
    await expect(page.getByText(/^Closed · /)).toBeVisible()
  })

  test('the admin sitting page disables Close with the reason while an exam runs', async ({
    page,
  }) => {
    const { sittingId } = await seedSitting({
      status: 'open',
      people: [{ name: 'E2E CloseGuard Admin', entries: [{ state: 'running' }] }],
    })
    await page.goto(`/app/admin/internal-exams/sittings/${sittingId}`)
    await expect(page.getByRole('button', { name: 'Close sitting' })).toBeDisabled()
    await expect(page.getByText('1 student is still writing.')).toBeVisible()
  })
})
