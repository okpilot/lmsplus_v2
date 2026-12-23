import { expect, type Page, test } from '@playwright/test'
import { cleanupIdentityUsers, E2E_IDENTITY_EMAIL_PREFIX } from './helpers/identity-user-cleanup'
import { getAdminClient } from './helpers/supabase'

// #2319: the whole path of name and date of birth, with the admin auth state for staff.
test.use({ storageState: 'e2e/.auth/admin.json' })

const PASSWORD = 'e2e-identity-password-2026!'

/** Staff create the student in the dialog. Returns the new user id. */
async function createStudentAsStaff(page: Page, email: string, name: string) {
  await page.goto('/app/admin/students')
  await expect(page).toHaveURL(/\/app\/admin\/students$/)
  await page.getByRole('button', { name: 'New Student' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(/date of birth/i)).toBeVisible()
  await dialog.getByLabel('Email').fill(email)
  await dialog.getByLabel('Full name').fill(name)
  await dialog.getByLabel(/date of birth/i).fill('1990-05-04')
  await dialog.getByRole('button', { name: 'Create Student' }).click()
  await expect(page.getByText('Student created.')).toBeVisible({ timeout: 10_000 })

  const admin = getAdminClient()
  const { data, error } = await admin.from('users').select('id').eq('email', email).single()
  if (error) throw new Error(`created student lookup: ${error.message}`)
  // Stands in for the set-password link of the login instructions.
  const password = await admin.auth.admin.updateUserById(data.id, { password: PASSWORD })
  if (password.error) throw new Error(`set password: ${password.error.message}`)
  return data.id as string
}

test.describe('Identity of a student', () => {
  test.afterEach(async () => {
    await cleanupIdentityUsers()
  })

  test('a new student confirms and corrects the data, and staff see both changes', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000)
    const stamp = Date.now()
    const email = `${E2E_IDENTITY_EMAIL_PREFIX}${stamp}@lmsplus.local`
    const name = `E2E Identity ${stamp}`
    const corrected = `${name} Corrected`
    const studentId = await createStudentAsStaff(page, email, name)

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const student = await context.newPage()
      await student.goto('/')
      await student.getByLabel('Email address').fill(email)
      await student.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await student.getByRole('button', { name: 'Sign in' }).click()
      await student.waitForURL('**/consent', { timeout: 15_000 })
      await student.getByRole('checkbox', { name: /terms of service/i }).check()
      await student.getByRole('checkbox', { name: /privacy policy/i }).check()
      await student.getByRole('button', { name: 'Continue' }).click()

      await student.waitForURL('**/identity', { timeout: 15_000 })
      // The step holds: the app is closed to the student, also after a new load.
      await student.goto('/app/settings')
      await expect(student).toHaveURL(/\/identity$/)
      await student.reload()
      await expect(student).toHaveURL(/\/identity$/)
      await expect(student.getByText(name)).toBeVisible()
      // The date that staff entered never reaches the page, also not in the page data.
      expect(await student.content()).not.toContain('1990-05-04')
      await expect(student.getByLabel(/^date of birth/i)).toHaveValue('')
      await student.getByLabel(/^date of birth/i).fill('1991-06-07')
      await student.getByRole('button', { name: 'Continue' }).click()
      await student.waitForURL('**/app/dashboard', { timeout: 15_000 })

      await student.goto('/app/settings')
      await expect(student).toHaveURL(/\/app\/settings$/)
      await student.getByLabel('Full name').fill(corrected)
      await student.getByLabel(/^date of birth/i).fill('1992-07-08')
      await student
        .locator('form')
        .filter({ has: student.getByLabel('Full name') })
        .getByRole('button', { name: /save/i })
        .click()
      const admin = getAdminClient()
      await expect
        .poll(async () => {
          const { data, error } = await admin
            .from('users')
            .select('full_name, date_of_birth')
            .eq('id', studentId)
            .single()
          if (error) throw new Error(error.message)
          return data
        })
        .toEqual({ full_name: corrected, date_of_birth: '1992-07-08' })

      // A new load shows the saved values.
      await student.reload()
      await expect(student).toHaveURL(/\/app\/settings$/)
      await expect(student.getByLabel('Full name')).toHaveValue(corrected)
      await expect(student.getByLabel(/^date of birth/i)).toHaveValue('1992-07-08')
    } finally {
      await context.close()
    }

    await page.goto(`/app/admin/dashboard/students/${studentId}`)
    await expect(page).toHaveURL(new RegExp(`/app/admin/dashboard/students/${studentId}$`))
    // The old name is only in the change list.
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
    await expect(page.getByText(corrected, { exact: true }).first()).toBeVisible()
    // Both dates in the forms of the shared UTC formatter (R-UI).
    await expect(page.getByText('07 Jun 1991', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('08 Jul 1992', { exact: true }).first()).toBeVisible()
  })
})
