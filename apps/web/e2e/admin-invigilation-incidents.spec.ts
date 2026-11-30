import { readFileSync } from 'node:fs'
import { type Browser, expect, type Page, test } from '@playwright/test'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser, INSTRUCTOR_TEST_EMAIL } from './helpers/instructor-supabase'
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

const NAME = 'E2E Incident Runner'

async function seed(status: 'open' | 'scheduled' | 'closed' = 'open') {
  const { userId } = await ensureInstructorTestUser()
  return seedSitting({
    status,
    invigilatorId: userId,
    people: [{ name: NAME, entries: [{ state: 'running' }] }],
  })
}

async function logIncident(page: Page, category: string, text: string) {
  await page.getByRole('button', { name: 'Log incident' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: category }).click()
  await dialog.getByRole('textbox').fill(text)
  await dialog.getByRole('button', { name: 'Log incident' }).click()
  await expect(dialog).toHaveCount(0)
}

const item = (page: Page, text: string) => page.getByRole('listitem').filter({ hasText: text })

async function adminContext(browser: Browser) {
  const context = await browser.newContext({ storageState: 'e2e/.auth/admin.json' })
  return { context, page: await context.newPage() }
}

test.describe('Incident log: instructor on own Open sitting', () => {
  test('B16: log an incident; the log shows category, text and logged-by; newest first', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await expect(page.getByText('Incident log (0)')).toBeVisible()
    await expect(page.getByText('No incidents logged.')).toBeVisible()
    await logIncident(page, 'Technical problem', 'First: laptop froze')
    await expect(page.getByText('Incident log (1)')).toBeVisible()
    const first = item(page, 'First: laptop froze')
    await expect(first).toContainText('Technical problem')
    await expect(first).toContainText('Logged by E2E Instructor User')
    await expect(first).toContainText(/\d{2}:\d{2}:\d{2} UTC/)
    await logIncident(page, 'Disturbance', 'Second: noise outside')
    await expect(page.getByText('Incident log (2)')).toBeVisible()
    const texts = await page
      .getByRole('listitem')
      .filter({ hasText: /First: laptop froze|Second: noise outside/ })
      .allTextContents()
    expect(texts[0]).toContain('Second: noise outside')
    expect(texts[1]).toContain('First: laptop froze')
    await page.reload()
    await expect(page.getByText('Incident log (2)')).toBeVisible()
    await page.context().close()
  })

  test('B18: at 800 px a 1000-char unbroken text causes no horizontal scroll and stacks; at 1280 it is a grid; dialog buttons visible', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.setViewportSize({ width: 800, height: 800 })
    await page.goto(`/app/invigilation/${sittingId}`)
    await page.getByRole('button', { name: 'Log incident' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: 'Other' }).click()
    await dialog.getByRole('textbox').fill('x'.repeat(1000))
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: 'Log incident' })).toBeInViewport()
    for (const label of ['Disturbance', 'Technical problem', 'Suspected misconduct', 'Other']) {
      await expect(dialog.getByRole('radio', { name: label })).toBeInViewport()
    }
    await dialog.getByRole('button', { name: 'Log incident' }).click()
    await expect(dialog).toHaveCount(0)
    const fits = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      )
    expect(await fits()).toBe(true)
    const display = () => item(page, 'x'.repeat(50)).evaluate((el) => getComputedStyle(el).display)
    expect(await display()).not.toBe('grid')
    await page.setViewportSize({ width: 1280, height: 800 })
    expect(await display()).toBe('grid')
    expect(await fits()).toBe(true)
    await page.context().close()
  })
})

test.describe('Incident log: sitting status', () => {
  test('B17: Scheduled has no Log incident; Closed has it', async ({ browser }) => {
    const scheduled = await seed('scheduled')
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${scheduled.sittingId}`)
    await expect(page.getByText(NAME)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Log incident' })).toHaveCount(0)
    await cleanupE2eExamSittings()
    const closed = await seed('closed')
    await page.goto(`/app/invigilation/${closed.sittingId}`)
    await expect(page.getByRole('button', { name: 'Log incident' })).toBeVisible()
    await page.context().close()
  })
})

test.describe('Incident log: admin', () => {
  test('B19: an admin logs an incident; Logged by is the admin', async ({ browser }) => {
    const { sittingId } = await seed()
    const { context, page } = await adminContext(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await logIncident(page, 'Suspected misconduct', 'Admin saw a second screen')
    const row = item(page, 'Admin saw a second screen')
    await expect(row).toContainText('Logged by E2E Admin User')
    await expect(row).not.toContainText('E2E Instructor User')
    await context.close()
  })

  test('B20: the admin export of the instructor holds the incident as metadata only', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const instructor = await signInAsInstructor(browser)
    await instructor.goto(`/app/invigilation/${sittingId}`)
    await logIncident(instructor, 'Other', 'B20-secret-incident-text')
    await instructor.context().close()

    const { context, page } = await adminContext(browser)
    await page.goto(
      `/app/admin/students?role=instructor&search=${encodeURIComponent(INSTRUCTOR_TEST_EMAIL)}`,
    )
    const row = page.getByRole('row').filter({ hasText: INSTRUCTOR_TEST_EMAIL })
    await row.getByRole('button', { name: 'Export data' }).click()
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('dialog').getByRole('button', { name: 'Export' }).click()
    const path = await (await downloadPromise).path()
    const raw = readFileSync(path, 'utf8')
    expect(raw).not.toContain('B20-secret-incident-text')
    const payload = JSON.parse(raw) as {
      exam_sitting_incidents?: Array<Record<string, unknown>>
    }
    const mine = (payload.exam_sitting_incidents ?? []).filter((i) => i.sitting_id === sittingId)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toHaveProperty('edited_at')
    expect(mine[0]).toHaveProperty('deleted_at')
    expect(mine[0]).toHaveProperty('category', 'other')
    expect(Object.keys(mine[0] ?? {})).not.toContain('incident_text')
    await context.close()
  })
})
