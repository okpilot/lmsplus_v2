import { expect, type Page, test } from '@playwright/test'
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

async function expectTableFits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 })
  await page.goto('/app/invigilation')
  await expect(page.locator('tbody a[href^="/app/invigilation/"]').first()).toBeVisible()
  const fits = await page.evaluate(() => {
    const c = document.querySelector('[data-slot="table-container"]')
    const d = document.documentElement
    return {
      container: c ? c.scrollWidth <= c.clientWidth : false,
      document: d.scrollWidth <= d.clientWidth,
    }
  })
  expect(fits).toEqual({ container: true, document: true })
}

test.describe('Invigilation list fits the viewport', () => {
  test.use({ storageState: 'e2e/.auth/admin.json' })
  for (const width of [800, 1280]) {
    test(`admin list fits at ${width}px`, async ({ page }) => {
      await seedSitting({ status: 'open', people: [{ name: 'E2E Fit Candidate', entries: [] }] })
      await expectTableFits(page, width)
    })
  }

  for (const width of [800, 1024]) {
    test(`instructor list fits at ${width}px`, async ({ browser }) => {
      const { userId } = await ensureInstructorTestUser()
      await seedSitting({
        status: 'open',
        invigilatorId: userId,
        people: [{ name: 'E2E Fit Candidate', entries: [] }],
      })
      const page = await signInAsInstructor(browser)
      await expectTableFits(page, width)
      await page.context().close()
    })
  }
})
