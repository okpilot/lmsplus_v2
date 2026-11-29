import type { Browser, Page } from '@playwright/test'
import { INSTRUCTOR_TEST_EMAIL, INSTRUCTOR_TEST_PASSWORD } from './instructor-supabase'

export async function signInAsInstructor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/')
  await page.getByLabel('Email address').fill(INSTRUCTOR_TEST_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(INSTRUCTOR_TEST_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL('**/app/invigilation', { timeout: 15_000 })
  return page
}
