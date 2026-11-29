import { type Browser, expect, type Page, test } from '@playwright/test'
import {
  ensureInstructorTestUser,
  INSTRUCTOR_TEST_EMAIL,
  INSTRUCTOR_TEST_PASSWORD,
} from './helpers/instructor-supabase'

// Default storage state is the e2e student (e2e/.auth/user.json).

async function signInAsInstructor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/')
  await page.getByLabel('Email address').fill(INSTRUCTOR_TEST_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(INSTRUCTOR_TEST_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL('**/app/invigilation', { timeout: 15_000 })
  return page
}

test.describe('Instructor invigilation shell', () => {
  test.beforeAll(async () => {
    await ensureInstructorTestUser()
  })

  test('instructor login lands on the invigilation page with three tabs and only the Invigilation nav item', async ({
    browser,
  }) => {
    const page = await signInAsInstructor(browser)
    await expect(page.getByRole('heading', { name: 'Exam invigilation' })).toBeVisible()
    for (const name of ['Today', 'Upcoming', 'Past']) {
      await expect(page.getByRole('tab', { name })).toBeVisible()
    }
    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    await expect(nav.getByRole('link', { name: 'Exam invigilation' })).toBeVisible()
    for (const name of ['Dashboard', 'Quiz', 'Reports', 'Students']) {
      await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0)
    }
    await page.context().close()
  })

  test('instructor on the admin dashboard is bounced away', async ({ browser }) => {
    const page = await signInAsInstructor(browser)
    await page.goto('/app/admin/dashboard')
    await expect(page).not.toHaveURL(/\/app\/admin\//, { timeout: 10_000 })
    await page.context().close()
  })

  test('instructor on an unknown sitting url sees the root not-found page', async ({ browser }) => {
    const page = await signInAsInstructor(browser)
    await page.goto('/app/invigilation/6f1c2a3e-9b4d-4c8e-8a57-0d2b1e3f4a5c')
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({
      timeout: 10_000,
    })
    await page.context().close()
  })
})

test.describe('Student and invigilation', () => {
  test.use({ storageState: 'e2e/.auth/user.json' })

  test('student visiting /app/invigilation ends on the dashboard', async ({ page }) => {
    await page.goto('/app/invigilation')
    await expect(page).toHaveURL(/\/app\/dashboard$/, { timeout: 10_000 })
  })

  test('student sidebar has no Exam invigilation link', async ({ page }) => {
    await page.goto('/app/dashboard')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    await expect(nav.getByRole('link', { name: 'Dashboard' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Exam invigilation' })).toHaveCount(0)
  })
})
