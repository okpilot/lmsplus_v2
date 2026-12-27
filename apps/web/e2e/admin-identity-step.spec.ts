import { expect, type Page, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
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

/** A new student signs in and accepts the documents. The identity step is then open. */
async function openStepAsStudent(student: Page, email: string) {
  await student.goto('/')
  await student.getByLabel('Email address').fill(email)
  await student.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await student.getByRole('button', { name: 'Sign in' }).click()
  await student.waitForURL('**/consent', { timeout: 15_000 })
  await student.getByRole('checkbox', { name: /terms of service/i }).check()
  await student.getByRole('checkbox', { name: /privacy policy/i }).check()
  await student.getByRole('button', { name: 'Continue' }).click()
  await student.waitForURL('**/identity', { timeout: 15_000 })
}

test.describe('Identity of a student', () => {
  test.afterEach(async () => {
    await cleanupIdentityUsers()
  })

  test('a name that the student corrected stays when staff save a course from an old list', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const stamp = Date.now()
    const email = `${E2E_IDENTITY_EMAIL_PREFIX}old-row-${stamp}@lmsplus.local`
    const name = `E2E Old Row ${stamp}`
    const corrected = `${name} Corrected`
    const studentId = await createStudentAsStaff(page, email, name)
    const admin = getAdminClient()
    const authorsOfChanges = async () => {
      const { data, error } = await admin
        .from('user_identity_changes')
        .select('field, changed_by')
        .eq('user_id', studentId)
      if (error) throw new Error(error.message)
      return data
    }

    // Staff open the list and the dialog before the correction: the dialog holds the old row.
    await page.goto('/app/admin/students')
    await expect(page).toHaveURL(/\/app\/admin\/students$/)
    await page
      .getByRole('row')
      .filter({ hasText: name })
      .getByRole('button', { name: 'Edit student' })
      .click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Full name')).toHaveValue(name)

    const student = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
      { auth: { persistSession: false } },
    )
    const signIn = await student.auth.signInWithPassword({ email, password: PASSWORD })
    if (signIn.error) throw new Error(`student sign-in: ${signIn.error.message}`)
    const own = await student.from('users').update({ full_name: corrected }).eq('id', studentId)
    if (own.error) throw new Error(`student correction: ${own.error.message}`)
    const ownChange = [{ field: 'full_name', changed_by: studentId }]
    expect(await authorsOfChanges()).toEqual(ownChange)

    // The shared cleanup of this file does not remove enrolments.
    try {
      // Any course serves: the student has none, so the first box of the group is a change.
      const course = dialog.getByRole('group', { name: 'Courses' }).getByRole('checkbox').first()
      await expect(course).not.toBeChecked()
      await course.check()
      await dialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(page.getByText('Student updated')).toBeVisible({ timeout: 10_000 })

      const enrolled = await admin
        .from('course_enrolments')
        .select('id')
        .eq('user_id', studentId)
        .is('deleted_at', null)
      if (enrolled.error) throw new Error(enrolled.error.message)
      expect(enrolled.data).toHaveLength(1)
      const stored = await admin.from('users').select('full_name').eq('id', studentId).single()
      if (stored.error) throw new Error(stored.error.message)
      expect(stored.data.full_name).toBe(corrected)
      expect(await authorsOfChanges()).toEqual(ownChange)

      await page.goto(`/app/admin/dashboard/students/${studentId}`)
      await expect(page).toHaveURL(new RegExp(`/app/admin/dashboard/students/${studentId}$`))
      // The change list has one change of the name: the one of the student.
      await expect(page.getByRole('row').filter({ hasText: 'Full name' })).toHaveCount(1)
    } finally {
      const removed = await admin
        .from('course_enrolments')
        .update({ deleted_at: new Date().toISOString() })
        .eq('user_id', studentId)
        .is('deleted_at', null)
        .select('id')
      if (removed.error) console.error('enrolment cleanup:', removed.error.message)
    }
  })

  test('a date that the student corrects during the save stays, and Continue saves it', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000)
    const stamp = Date.now()
    const email = `${E2E_IDENTITY_EMAIL_PREFIX}held-${stamp}@lmsplus.local`
    const studentId = await createStudentAsStaff(page, email, `E2E Held Save ${stamp}`)
    const storedDate = async () => {
      const { data, error } = await getAdminClient()
        .from('users')
        .select('date_of_birth')
        .eq('id', studentId)
        .single()
      if (error) throw new Error(error.message)
      return data.date_of_birth
    }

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

      let release = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      await student.route('**/identity', async (route) => {
        if (route.request().method() === 'POST') await held
        await route.continue()
      })

      const field = student.getByLabel(/^date of birth/i)
      await field.fill('1991-06-07')
      const saveRequest = student.waitForRequest(
        (request) => request.method() === 'POST' && request.url().endsWith('/identity'),
      )
      await student.getByRole('button', { name: 'Continue' }).click()
      const request = await saveRequest
      await field.fill('1992-07-08')
      release()
      await (await request.response())?.finished()

      await expect(student.getByRole('status').filter({ hasText: 'Not saved yet' })).toBeVisible()
      await expect(student).toHaveURL(/\/identity$/)
      await expect(field).toHaveValue('1992-07-08')
      expect(await storedDate()).toBe('1991-06-07')

      await student.getByRole('button', { name: 'Continue' }).click()
      await student.waitForURL('**/app/dashboard', { timeout: 15_000 })
      expect(await storedDate()).toBe('1992-07-08')
    } finally {
      await context.close()
    }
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
      await expect(student).toHaveURL(/\/identity\?next=%2Fapp%2Fsettings$/)
      await student.reload()
      await expect(student).toHaveURL(/\/identity\?next=%2Fapp%2Fsettings$/)
      await expect(student.getByText(name)).toBeVisible()
      // The date that staff entered never reaches the page, also not in the page data.
      expect(await student.content()).not.toContain('1990-05-04')
      await expect(student.getByLabel(/^date of birth/i)).toHaveValue('')
      // React clears a date that is typed before it runs on the page.
      await expect(async () => {
        await student.getByLabel(/^date of birth/i).fill('1991-06-07', { timeout: 2_000 })
        await student.getByRole('button', { name: 'Continue' }).click({ timeout: 2_000 })
        await expect(student).toHaveURL(/\/app\/settings$/, { timeout: 10_000 })
      }).toPass({ timeout: 40_000 })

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

  test('a student who asked for the internal exam page lands on it after the step', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000)
    const email = `${E2E_IDENTITY_EMAIL_PREFIX}next-${Date.now()}@lmsplus.local`
    await createStudentAsStaff(page, email, 'E2E Asked Page')

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const student = await context.newPage()
      await openStepAsStudent(student, email)
      await student.goto('/app/internal-exam')
      await expect(student).toHaveURL(/\/identity(\?|$)/)

      // React clears a date that is typed before it runs on the page.
      await expect(async () => {
        await student.getByLabel(/^date of birth/i).fill('1991-06-07', { timeout: 2_000 })
        await student.getByRole('button', { name: 'Continue' }).click({ timeout: 2_000 })
        await expect(student).toHaveURL(/\/app\/internal-exam$/, { timeout: 10_000 })
      }).toPass({ timeout: 40_000 })
    } finally {
      await context.close()
    }
  })

  test('a sign out on the step closes the app to the next person', async ({ page, browser }) => {
    test.setTimeout(90_000)
    const email = `${E2E_IDENTITY_EMAIL_PREFIX}out-${Date.now()}@lmsplus.local`
    await createStudentAsStaff(page, email, 'E2E Shared Computer')

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const student = await context.newPage()
      await openStepAsStudent(student, email)
      const signOut = student.getByRole('button', { name: 'Sign out' })
      await expect(signOut).toBeVisible()

      await signOut.click()
      await expect(student.getByLabel('Email address')).toBeVisible({ timeout: 15_000 })
      expect(new URL(student.url()).pathname).toBe('/')

      await student.goto('/app/dashboard')
      await expect(student.getByLabel('Email address')).toBeVisible()
      expect(new URL(student.url()).pathname).toBe('/')
    } finally {
      await context.close()
    }
  })
})
