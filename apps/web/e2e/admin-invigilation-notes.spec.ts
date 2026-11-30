import { type Browser, expect, type Page, test } from '@playwright/test'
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

const NAME = 'E2E Notes Runner'
const rowOf = (page: Page) => page.locator('tbody tr').filter({ hasText: NAME })

async function seedOpen(status: 'open' | 'scheduled' | 'closed' = 'open') {
  const { userId } = await ensureInstructorTestUser()
  return seedSitting({
    status,
    invigilatorId: userId,
    people: [{ name: NAME, entries: [{ state: 'running' }] }],
  })
}

async function addNote(page: Page, text: string) {
  await rowOf(page)
    .getByRole('button', { name: `Actions for ${NAME}` })
    .click()
  await page.getByRole('menuitem', { name: 'Add note' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill(text)
  await dialog.getByRole('button', { name: 'Add note' }).click()
  await expect(dialog).toHaveCount(0)
}

async function expandRow(page: Page) {
  await rowOf(page)
    .getByRole('button', { name: /details for/i })
    .click()
}

test.describe('Notes: instructor on own Open sitting', () => {
  test('A26: add a note via the row menu; suffix shows; expanded row shows text, author and UTC time', async ({
    browser,
  }) => {
    const { sittingId } = await seedOpen()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await addNote(page, 'Candidate glanced at a phone')
    await expect(rowOf(page)).toContainText('Notes (1)')
    await expandRow(page)
    const item = page.getByRole('listitem').filter({ hasText: 'Candidate glanced at a phone' })
    await expect(item).toContainText('E2E Instructor User')
    await expect(item).toContainText(/\d{2}:\d{2}:\d{2} UTC/)
    await page.reload()
    await expect(rowOf(page)).toBeVisible()
    await expandRow(page)
    await expect(rowOf(page)).toContainText('Notes (1)')
    await expect(
      page.getByRole('listitem').filter({ hasText: 'Candidate glanced at a phone' }),
    ).toBeVisible()
    await page.context().close()
  })

  test('A28: the note text is not in the server-rendered page body', async ({ browser }) => {
    const { sittingId } = await seedOpen()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    const secret = 'A28-secret-note-text'
    await addNote(page, secret)
    await expect(rowOf(page)).toContainText('Notes (1)')
    const res = await page.request.get(`/app/invigilation/${sittingId}`)
    expect(await res.text()).not.toContain(secret)
    await page.context().close()
  })

  test('A29: at 800 px a 1000-char unbroken note causes no horizontal scroll and dialog buttons are visible', async ({
    browser,
  }) => {
    const { sittingId } = await seedOpen()
    const page = await signInAsInstructor(browser)
    await page.setViewportSize({ width: 800, height: 800 })
    await page.goto(`/app/invigilation/${sittingId}`)
    await rowOf(page)
      .getByRole('button', { name: `Actions for ${NAME}` })
      .click()
    await page.getByRole('menuitem', { name: 'Add note' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('x'.repeat(1000))
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: 'Add note' })).toBeInViewport()
    await dialog.getByRole('button', { name: 'Add note' }).click()
    await expect(dialog).toHaveCount(0)
    await expandRow(page)
    await expect(page.getByText('x'.repeat(50))).toBeVisible()
    const tableFits = () =>
      page
        .locator('[data-slot="table-container"]')
        .evaluate((el) => el.scrollWidth <= el.clientWidth)
    expect(await tableFits()).toBe(true)
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    )
    expect(fits).toBe(true)
    await page.setViewportSize({ width: 1280, height: 800 })
    expect(await tableFits()).toBe(true)
    await page.context().close()
  })
})

test.describe('Notes: sitting status', () => {
  test('A27: Scheduled has no Actions column or Add note; Closed has the column and Add note', async ({
    browser,
  }) => {
    const scheduled = await seedOpen('scheduled')
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${scheduled.sittingId}`)
    await expect(rowOf(page)).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: `Actions for ${NAME}` })).toHaveCount(0)
    await cleanupE2eExamSittings()
    const closed = await seedOpen('closed')
    await page.goto(`/app/invigilation/${closed.sittingId}`)
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(1)
    await page.getByRole('button', { name: `Actions for ${NAME}` }).click()
    await expect(page.getByRole('menuitem', { name: 'Add note' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menuitem', { name: 'Add note' })).toHaveCount(0)
    await expandRow(page)
    const head = await page.locator('thead th').count()
    const cells = await rowOf(page).locator('td').count()
    expect(cells).toBe(head)
    await page.context().close()
  })
})

async function adminContext(browser: Browser) {
  const context = await browser.newContext({ storageState: 'e2e/.auth/admin.json' })
  return { context, page: await context.newPage() }
}

test.describe('Notes: admin adds through the UI', () => {
  test('A30: an admin adds a note on the same sitting; the author shown is the admin', async ({
    browser,
  }) => {
    const { sittingId } = await seedOpen()
    const { context, page } = await adminContext(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await addNote(page, 'Admin observation')
    await expandRow(page)
    const item = page.getByRole('listitem').filter({ hasText: 'Admin observation' })
    await expect(item).toContainText('E2E Admin User')
    await expect(item).not.toContainText('E2E Instructor User')
    await context.close()
  })
})
