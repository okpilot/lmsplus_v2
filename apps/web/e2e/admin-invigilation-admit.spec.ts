import { expect, test } from '@playwright/test'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import { skipNearUtcRollover } from './helpers/utc-rollover'

test.beforeAll(async () => {
  await ensureInstructorTestUser()
})

test.beforeEach(() => {
  skipNearUtcRollover()
})

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

const ADMIT = /ID checked — admit|ID and room checked — admit/

test.describe('Admit from the live roster', () => {
  test('instructor admits one candidate; the other keeps the button; reload keeps it', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId } = await seedSitting({
      status: 'open',
      invigilatorId: userId,
      people: [
        { name: 'E2E Admit A', entries: [{ state: 'live' }] },
        { name: 'E2E Admit B', entries: [{ state: 'live' }] },
      ],
    })
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    const a = page.locator('tbody tr').filter({ hasText: 'E2E Admit A' })
    const b = page.locator('tbody tr').filter({ hasText: 'E2E Admit B' })
    await a.getByRole('button', { name: ADMIT }).click()
    await expect(a).toContainText('Admitted')
    await expect(a.getByRole('button', { name: ADMIT })).toHaveCount(0)
    await expect(b.getByRole('button', { name: ADMIT })).toHaveCount(1)
    await page.reload()
    await expect(a).toContainText('Admitted')
    await expect(a.getByRole('button', { name: ADMIT })).toHaveCount(0)
    await expect(b.getByRole('button', { name: ADMIT })).toHaveCount(1)
    await page.context().close()
  })

  for (const status of ['scheduled', 'closed'] as const) {
    test(`a ${status} sitting shows no Admit buttons`, async ({ browser }) => {
      const { userId } = await ensureInstructorTestUser()
      const { sittingId } = await seedSitting({
        status,
        invigilatorId: userId,
        people: [{ name: 'E2E Admit None', entries: [{ state: 'live' }] }],
      })
      const page = await signInAsInstructor(browser)
      await page.goto(`/app/invigilation/${sittingId}`)
      await expect(page.locator('tbody tr').filter({ hasText: 'E2E Admit None' })).toBeVisible()
      await expect(page.getByRole('button', { name: ADMIT })).toHaveCount(0)
      await page.context().close()
    })
  }
})

test.describe('Admin admits', () => {
  test.use({ storageState: 'e2e/.auth/admin.json' })

  test('admin admits a candidate on an open sitting', async ({ page }) => {
    const { sittingId } = await seedSitting({
      status: 'open',
      people: [{ name: 'E2E Admit Admin', entries: [{ state: 'live' }] }],
    })
    await page.goto(`/app/invigilation/${sittingId}`)
    const row = page.locator('tbody tr').filter({ hasText: 'E2E Admit Admin' })
    await row.getByRole('button', { name: ADMIT }).click()
    await expect(row).toContainText('Admitted')
    await expect(row.getByRole('button', { name: ADMIT })).toHaveCount(0)
  })
})
