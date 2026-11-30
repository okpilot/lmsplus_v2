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

const NAME = 'E2E NoteEdit Runner'
const rowOf = (page: Page) => page.locator('tbody tr').filter({ hasText: NAME })
const item = (page: Page, text: string) => page.getByRole('listitem').filter({ hasText: text })

async function seed(status: 'open' | 'scheduled' | 'closed' = 'open') {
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

async function adminAdds(browser: Browser, sittingId: string, text: string) {
  const context = await browser.newContext({ storageState: 'e2e/.auth/admin.json' })
  const page = await context.newPage()
  await page.goto(`/app/invigilation/${sittingId}`)
  await addNote(page, text)
  return { context, page }
}

test.describe('Note edit and delete', () => {
  test('A31: instructor edits own note, then deletes it with confirm', async ({ browser }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await addNote(page, 'Original wording')
    await expandRow(page)
    await item(page, 'Original wording').getByRole('button', { name: 'Edit' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('textbox')).toHaveValue('Original wording')
    await dialog.getByRole('textbox').fill('Corrected wording')
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(item(page, 'Corrected wording')).toContainText(
      /Edited \d{2}:\d{2}:\d{2} UTC by E2E Instructor User/,
    )
    await expect(page.getByText('Original wording')).toHaveCount(0)
    await expect(rowOf(page)).toContainText('Notes (1)')
    await page.reload()
    await expect(rowOf(page)).toBeVisible()
    await expandRow(page)
    await expect(item(page, 'Corrected wording')).toContainText(
      /Edited \d{2}:\d{2}:\d{2} UTC by E2E Instructor User/,
    )
    await expect(page.getByText('Original wording')).toHaveCount(0)
    await expect(rowOf(page)).toContainText('Notes (1)')
    await item(page, 'Corrected wording').getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete note' }).click()
    await expect(page.getByText('Corrected wording')).toHaveCount(0)
    await expect(rowOf(page)).not.toContainText('Notes (')
    await page.reload()
    await expect(rowOf(page)).toBeVisible()
    await expandRow(page)
    await expect(page.getByText('Corrected wording')).toHaveCount(0)
    await expect(page.getByText('No notes.')).toBeVisible()
    await expect(rowOf(page)).not.toContainText('Notes (')
    await page.context().close()
  })

  test('A32: an instructor has no controls on an admin note; the admin has controls on both', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await addNote(page, 'Instructor note')
    const admin = await adminAdds(browser, sittingId, 'Admin note')
    await page.reload()
    await expandRow(page)
    await expect(item(page, 'Admin note')).toBeVisible()
    await expect(item(page, 'Admin note').getByRole('button', { name: 'Edit' })).toHaveCount(0)
    await expect(item(page, 'Admin note').getByRole('button', { name: 'Delete' })).toHaveCount(0)
    await expect(item(page, 'Instructor note').getByRole('button', { name: 'Edit' })).toHaveCount(1)
    await expandRow(admin.page)
    for (const text of ['Admin note', 'Instructor note']) {
      await expect(item(admin.page, text).getByRole('button', { name: 'Edit' })).toHaveCount(1)
      await expect(item(admin.page, text).getByRole('button', { name: 'Delete' })).toHaveCount(1)
    }
    await admin.context.close()
    await page.context().close()
  })

  test('A33: Scheduled shows no controls; Closed shows them', async ({ browser }) => {
    const { sittingId } = await seed('closed')
    const admin = await browser.newContext({ storageState: 'e2e/.auth/admin.json' })
    const page = await admin.newPage()
    await page.goto(`/app/invigilation/${sittingId}`)
    await addNote(page, 'Closed sitting note')
    await expandRow(page)
    await expect(
      item(page, 'Closed sitting note').getByRole('button', { name: 'Edit' }),
    ).toHaveCount(1)
    await cleanupE2eExamSittings()
    const scheduled = await seed('scheduled')
    await page.goto(`/app/invigilation/${scheduled.sittingId}`)
    await expect(rowOf(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
    await admin.close()
  })

  test('A34: at 800 px a 1000-char unbroken edit causes no horizontal scroll; dialogs keep buttons visible', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.setViewportSize({ width: 800, height: 800 })
    await page.goto(`/app/invigilation/${sittingId}`)
    await addNote(page, 'short')
    await expandRow(page)
    await item(page, 'short').getByRole('button', { name: 'Edit' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('y'.repeat(1000))
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeInViewport()
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect(dialog).toHaveCount(0)
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    )
    expect(fits).toBe(true)
    await page.getByRole('button', { name: 'Delete' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeInViewport()
    await expect(confirm.getByRole('button', { name: 'Delete note' })).toBeInViewport()
    await page.context().close()
  })

  test('A35: after an edit the server-rendered body contains neither the old nor the new text', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await addNote(page, 'A35-old-secret')
    await expandRow(page)
    await item(page, 'A35-old-secret').getByRole('button', { name: 'Edit' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('A35-new-secret')
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect(item(page, 'A35-new-secret')).toBeVisible()
    await page.reload()
    await expect(rowOf(page)).toBeVisible()
    await expandRow(page)
    await expect(item(page, 'A35-new-secret')).toContainText(
      /Edited \d{2}:\d{2}:\d{2} UTC by E2E Instructor User/,
    )
    await expect(page.getByText('A35-old-secret')).toHaveCount(0)
    await expect(rowOf(page)).toContainText('Notes (1)')
    const body = await (await page.request.get(`/app/invigilation/${sittingId}`)).text()
    expect(body).not.toContain('A35-old-secret')
    expect(body).not.toContain('A35-new-secret')
    await page.context().close()
  })
})
