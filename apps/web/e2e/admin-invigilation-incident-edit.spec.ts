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

const NAME = 'E2E IncidentEdit Runner'
const item = (page: Page, text: string) => page.getByRole('listitem').filter({ hasText: text })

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

async function adminLogs(browser: Browser, sittingId: string, text: string) {
  const context = await browser.newContext({ storageState: 'e2e/.auth/admin.json' })
  const page = await context.newPage()
  await page.goto(`/app/invigilation/${sittingId}`)
  await logIncident(page, 'Other', text)
  return { context, page }
}

test.describe('Incident edit and delete', () => {
  test('B27: instructor edits category and text, then deletes with confirm', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await logIncident(page, 'Disturbance', 'Original incident')
    await item(page, 'Original incident').getByRole('button', { name: 'Edit' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('radio', { name: 'Disturbance' })).toBeChecked()
    await expect(dialog.getByRole('textbox')).toHaveValue('Original incident')
    await dialog.getByRole('radio', { name: 'Technical problem' }).click()
    await dialog.getByRole('textbox').fill('Corrected incident')
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect(dialog).toHaveCount(0)
    const edited = item(page, 'Corrected incident')
    await expect(edited).toContainText('Technical problem')
    await expect(edited).toContainText(/Edited \d{2}:\d{2}:\d{2} UTC by E2E Instructor User/)
    await expect(page.getByText('Original incident')).toHaveCount(0)
    await expect(page.getByText('Incident log (1)')).toBeVisible()
    await edited.getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete incident' }).click()
    await expect(page.getByText('Corrected incident')).toHaveCount(0)
    await expect(page.getByText('Incident log (0)')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Incident log (0)')).toBeVisible()
    await page.context().close()
  })

  test('B28: instructor has no controls on an admin incident; admin has controls on both; Scheduled none; Closed present', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await logIncident(page, 'Other', 'Instructor incident')
    const admin = await adminLogs(browser, sittingId, 'Admin incident')
    await page.reload()
    await expect(item(page, 'Admin incident')).toBeVisible()
    await expect(item(page, 'Admin incident').getByRole('button', { name: 'Edit' })).toHaveCount(0)
    await expect(item(page, 'Admin incident').getByRole('button', { name: 'Delete' })).toHaveCount(
      0,
    )
    await expect(
      item(page, 'Instructor incident').getByRole('button', { name: 'Edit' }),
    ).toHaveCount(1)
    await admin.page.reload()
    for (const text of ['Admin incident', 'Instructor incident']) {
      await expect(item(admin.page, text).getByRole('button', { name: 'Edit' })).toHaveCount(1)
      await expect(item(admin.page, text).getByRole('button', { name: 'Delete' })).toHaveCount(1)
    }
    await admin.context.close()
    await page.context().close()
    await cleanupE2eExamSittings()

    const closed = await seed('closed')
    const closedAdmin = await adminLogs(browser, closed.sittingId, 'Closed incident')
    await expect(
      item(closedAdmin.page, 'Closed incident').getByRole('button', { name: 'Edit' }),
    ).toHaveCount(1)
    await cleanupE2eExamSittings()

    const scheduled = await seed('scheduled')
    await closedAdmin.page.goto(`/app/invigilation/${scheduled.sittingId}`)
    await expect(closedAdmin.page.getByText(NAME)).toBeVisible()
    await expect(closedAdmin.page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
    await expect(closedAdmin.page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(
      0,
    )
    await closedAdmin.context.close()
  })

  test('B29: at 800 px the edit and confirm dialogs fit; buttons sit under the text below lg', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.setViewportSize({ width: 800, height: 800 })
    await page.goto(`/app/invigilation/${sittingId}`)
    await logIncident(page, 'Other', 'short')
    await item(page, 'short').getByRole('button', { name: 'Edit' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('y'.repeat(1000))
    for (const label of ['Disturbance', 'Technical problem', 'Suspected misconduct', 'Other']) {
      await expect(dialog.getByRole('radio', { name: label })).toBeInViewport()
    }
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeInViewport()
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect(dialog).toHaveCount(0)
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    )
    expect(fits).toBe(true)
    const row = item(page, 'y'.repeat(50))
    await expect(row.getByText('y'.repeat(50))).toBeVisible()
    const textBox = await row.getByText('y'.repeat(50)).boundingBox()
    const editBox = await row.getByRole('button', { name: 'Edit' }).boundingBox()
    expect(textBox).not.toBeNull()
    expect(editBox).not.toBeNull()
    if (!textBox || !editBox) throw new Error('missing bounding box')
    expect(editBox.y).toBeGreaterThanOrEqual(textBox.y + textBox.height - 1)
    await row.getByRole('button', { name: 'Delete' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeInViewport()
    await expect(confirm.getByRole('button', { name: 'Delete incident' })).toBeInViewport()
    await page.context().close()
  })

  test('B30: after an edit the server-rendered body holds the current text and not the old', async ({
    browser,
  }) => {
    const { sittingId } = await seed()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)
    await logIncident(page, 'Other', 'B30-old-text')
    await item(page, 'B30-old-text').getByRole('button', { name: 'Edit' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('B30-new-text')
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect(item(page, 'B30-new-text')).toBeVisible()
    const body = await (await page.request.get(`/app/invigilation/${sittingId}`)).text()
    expect(body).toContain('B30-new-text')
    expect(body).not.toContain('B30-old-text')
    await page.context().close()
  })
})
