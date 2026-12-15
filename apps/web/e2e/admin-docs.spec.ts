import { expect, test } from '@playwright/test'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import { TEST_EMAIL, TEST_PASSWORD } from './helpers/supabase'

// Read-only spec: creates and mutates no rows, so no cleanup is required.
test.use({ storageState: 'e2e/.auth/admin.json', viewport: { width: 1280, height: 800 } })

const QUERY = 'who can use it'
const SECTION_URL = /\/app\/docs\/overview#who-can-use-it$/

test.describe('Admin docs — layout', () => {
  test('the sidebar Docs link opens the docs without the app shell', async ({ page }) => {
    await page.goto('/app/dashboard')
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Docs' })
      .click()
    await expect(page).toHaveURL(/\/app\/docs$/, { timeout: 30000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Docs pages' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0)
  })

  test('shows the table of contents at 1280px with the first section current', async ({ page }) => {
    await page.goto('/app/docs/overview')
    const toc = page.getByRole('complementary', { name: 'On this page' })
    await expect(toc).toBeVisible()
    await expect(toc.getByRole('link', { name: 'Who can use it' })).toHaveAttribute(
      'aria-current',
      'location',
    )
  })

  test('the pager walks to the next page and a reload keeps the page and section', async ({
    page,
  }) => {
    await page.goto('/app/docs/overview#who-can-use-it')
    const toc = page.getByRole('complementary', { name: 'On this page' })
    await page
      .getByRole('navigation', { name: 'Previous and next page' })
      .getByRole('link', { name: /^Next:/ })
      .click()
    await expect(page).not.toHaveURL(/\/app\/docs\/overview/, { timeout: 30000 })
    await expect(page).toHaveURL(/\/app\/docs\/[a-z0-9-]+$/)
    const url = page.url()
    await page.reload()
    await expect(page).toHaveURL(url)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0)
    await expect(toc).toBeVisible()
  })

  test('a reload on a section link keeps the section current', async ({ page }) => {
    await page.goto('/app/docs/overview#who-can-use-it')
    await page.reload()
    await expect(page).toHaveURL(SECTION_URL)
    await expect(
      page
        .getByRole('complementary', { name: 'On this page' })
        .getByRole('link', { name: 'Who can use it' }),
    ).toHaveAttribute('aria-current', 'location')
  })

  test('shows an unknown page as not found', async ({ page }) => {
    await page.goto('/app/docs/nope')
    await expect(page.getByRole('heading', { name: /not found/i }).first()).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toHaveCount(0)
  })
})

test.describe('Admin docs — search', () => {
  for (const [name, key] of [
    ['Ctrl+K', 'Control+k'],
    ['Meta+K', 'Meta+k'],
  ] as const) {
    test(`${name} opens the search and Enter opens the highlighted section`, async ({ page }) => {
      await page.goto('/app/docs/roles')
      const search = page.getByRole('combobox', { name: 'Search docs' })
      // The shortcut works only after hydration; press again until the dialog opens.
      await expect(async () => {
        await page.keyboard.press(key)
        await expect(search).toBeVisible({ timeout: 500 })
      }).toPass({ timeout: 15_000 })
      await expect(search).toBeFocused()
      await search.fill(QUERY)
      await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('ArrowDown')
      await expect(page.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(SECTION_URL, { timeout: 30000 })
    })
  }
})

test.describe('Admin docs — phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the Menu sheet lists the pages and closes after a page is chosen', async ({ page }) => {
    await page.goto('/app/docs/overview')
    await page.getByRole('button', { name: 'Menu' }).click()
    const sheet = page.getByRole('dialog', { name: 'Docs' })
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: 'For students' }).click()
    await sheet.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await expect(page).toHaveURL(/\/app\/docs\/dashboard$/, { timeout: 30000 })
    await expect(sheet).toBeHidden()
  })

  test('the search opens as a full-screen sheet with a Close button', async ({ page }) => {
    await page.goto('/app/docs/overview')
    await page.getByRole('button', { name: 'Search docs' }).click()
    const sheet = page.getByRole('dialog', { name: 'Search docs' })
    await expect(sheet.getByRole('button', { name: 'Close' })).toBeVisible()
    await sheet.getByRole('combobox', { name: 'Search docs' }).fill(QUERY)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(SECTION_URL, { timeout: 30000 })
    await expect(sheet).toBeHidden()
  })
})

test.describe('Docs — access', () => {
  test('a student is bounced to the dashboard', async ({ browser }) => {
    const context = await browser.newContext({ storageState: undefined })
    const page = await context.newPage()
    await page.goto('/')
    await page.getByLabel('Email address').fill(TEST_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL('**/app/dashboard', { timeout: 15_000 })

    await page.goto('/app/docs')
    await expect(page).toHaveURL('/app/dashboard', { timeout: 10_000 })
    await page.goto('/app/docs/overview')
    await expect(page).toHaveURL('/app/dashboard', { timeout: 10_000 })
    await context.close()
  })

  test('an instructor is sent away from the docs', async ({ browser }) => {
    await ensureInstructorTestUser()
    const page = await signInAsInstructor(browser)
    await page.goto('/app/docs')
    await expect(page).toHaveURL('/app/invigilation', { timeout: 10_000 })
    await expect(page.getByRole('navigation', { name: 'Docs pages' })).toHaveCount(0)
    await page.context().close()
  })
})
