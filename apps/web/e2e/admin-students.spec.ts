// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { expect, test } from '@playwright/test'
import { TEST_IDENTITY } from '@repo/db/test-identity'
import { getAdminOrganizationId } from './helpers/admin-supabase'
import { cleanupE2eStudents, E2E_STUDENT_EMAIL_PREFIX } from './helpers/managed-student-cleanup'
import { getAdminClient, TEST_EMAIL, TEST_PASSWORD } from './helpers/supabase'

// Use admin auth state from admin-auth.setup.ts
test.use({ storageState: 'e2e/.auth/admin.json' })

// ── Helpers ───────────────────────────────────────────────────────────────────

const E2E_STUDENT_DOMAIN = '@lmsplus.local'

function uniqueEmail() {
  return `${E2E_STUDENT_EMAIL_PREFIX}${Date.now()}${E2E_STUDENT_DOMAIN}`
}

// ── Section 1: Navigation ─────────────────────────────────────────────────────

test.describe('Admin Student Management — Navigation', () => {
  test('admin can access /app/admin/students and sees heading', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()
  })

  test('Students link appears in the sidebar nav for admin users', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('link', { name: 'Students' })).toBeVisible()
  })
})

// ── Section 2: Table renders ──────────────────────────────────────────────────

test.describe('Admin Student Management — Table', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()
  })

  test('shows user count summary and table with expected columns', async ({ page }) => {
    // User count summary
    await expect(page.getByText(/\d+ users?/).first()).toBeVisible()

    // Column headers
    await expect(page.getByRole('columnheader', { name: 'Name' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Email' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Role' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
  })

  test('shows at least one row in the table (seed data present)', async ({ page }) => {
    await expect(page.getByTestId('tabpanel-students').locator('tbody tr').first()).toBeVisible()
  })

  test('shows New Student button', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'New Student' })).toBeVisible()
  })
})

// ── Section 3: Create student ─────────────────────────────────────────────────

test.describe('Admin Student Management — Create', () => {
  test.afterEach(async () => {
    await cleanupE2eStudents()
  })

  test('creates a new student and verifies they appear in the table', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()

    const email = uniqueEmail()
    const fullName = `E2E Student ${Date.now()}`

    // Open create dialog
    await page.getByRole('button', { name: 'New Student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await expect(page.getByRole('heading', { name: 'New Student', level: 2 })).toBeVisible()

    // Fill form fields
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Full name').fill(fullName)
    await page.getByLabel('Date of birth').fill('1990-05-04')

    // Submit
    await page.getByRole('button', { name: 'Create Student' }).click()

    // Post-create panel offers to send login instructions
    await expect(page.getByText('Student created.')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('button', { name: 'Send login instructions' })).toBeVisible()
    await page.getByRole('button', { name: 'Close' }).click()

    // Student should appear in the table after page reload (Server Component re-render)
    await page.reload()
    await expect(page.getByText(fullName)).toBeVisible({ timeout: 10_000 })
  })

  test('Create Student stays disabled until email and full name are filled', async ({ page }) => {
    await page.goto('/app/admin/students')
    await page.getByRole('button', { name: 'New Student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })

    const submit = page.getByRole('button', { name: 'Create Student' })
    await expect(submit).toBeDisabled()

    await page.getByLabel('Email').fill(uniqueEmail())
    await expect(submit).toBeDisabled()

    await page.getByLabel('Full name').fill('   ')
    await expect(submit).toBeDisabled()

    await page.getByLabel('Full name').fill('E2E Gate Student')
    await expect(submit).toBeDisabled()

    await page.getByLabel('Date of birth').fill('1990-05-04')
    await expect(submit).toBeEnabled()
    await expect(page).toHaveURL(/\/app\/admin\/students/)
  })
})

// ── Section 4: Edit student ───────────────────────────────────────────────────

test.describe('Admin Student Management — Edit', () => {
  test.afterEach(async () => {
    await cleanupE2eStudents()
  })

  test('creates a student, edits name via dialog, verifies update in table', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()

    const email = uniqueEmail()
    const originalName = `E2E Edit ${Date.now()}`

    // Create a dedicated student for this test
    await page.getByRole('button', { name: 'New Student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Full name').fill(originalName)
    await page.getByLabel('Date of birth').fill('1990-05-04')
    await page.getByRole('button', { name: 'Create Student' }).click()
    await expect(page.getByText('Student created.')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Close' }).click()
    await page.reload()

    // Find our student's row and click Edit
    const studentRow = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: originalName })
    await expect(studentRow).toBeVisible({ timeout: 10_000 })
    await studentRow.getByRole('button', { name: 'Edit student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })

    // Change name
    const nameInput = page.getByLabel('Full name')
    await nameInput.clear()
    const updatedName = `${originalName} (edited)`
    await nameInput.fill(updatedName)

    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByText('Student updated')).toBeVisible({ timeout: 10_000 })

    // Verify updated name after reload
    await page.reload()
    await expect(page.getByText(updatedName)).toBeVisible({ timeout: 10_000 })
  })
})

// ── Section 4b: Incomplete date of birth ──────────────────────────────────────

test.describe('Admin Student Management — Incomplete date of birth', () => {
  test.afterEach(async () => {
    await cleanupE2eStudents()
  })

  test('keeps the dialog open and says that a partly typed date is not complete', async ({
    page,
  }) => {
    // An existing student without a date of birth.
    const email = uniqueEmail()
    const fullName = `E2E Incomplete ${Date.now()}`
    const admin = getAdminClient()
    const orgId = await getAdminOrganizationId()
    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email,
      password: 'TempPass123!',
      email_confirm: true,
    })
    if (authError) throw new Error(`incomplete date setup auth: ${authError.message}`)
    const { error: insertError } = await admin.from('users').insert({
      id: authData.user.id,
      organization_id: orgId,
      email,
      full_name: fullName,
      role: 'student',
    })
    if (insertError) throw new Error(`incomplete date setup insert: ${insertError.message}`)

    await page.goto('/app/admin/students')
    await expect(page).toHaveURL(/\/app\/admin\/students$/)
    const studentRow = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: fullName })
    await studentRow.getByRole('button', { name: 'Edit student' }).click()
    const dialog = page.getByRole('dialog')
    const field = dialog.getByLabel('Date of birth')
    await field.focus()
    await field.pressSequentially('12')
    // The browser holds a part of a date: no value, bad input.
    expect(await field.evaluate((el: HTMLInputElement) => el.validity.badInput)).toBe(true)
    await expect(field).toHaveValue('')

    await dialog.getByRole('button', { name: 'Save Changes' }).click()

    await expect(dialog.getByRole('alert')).toHaveText(
      'The date of birth is not complete. Fill in day, month and year, or clear the field.',
    )
    await expect(field).toBeFocused()
    await expect(dialog).toBeVisible()
  })
})

// ── Section 5: Deactivate student ────────────────────────────────────────────

test.describe('Admin Student Management — Deactivate / Reactivate', () => {
  test.afterEach(async () => {
    await cleanupE2eStudents()
  })

  test('deactivates a student and verifies Inactive status', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()

    const email = uniqueEmail()
    const fullName = `E2E Deactivate ${Date.now()}`

    // Create the student first
    await page.getByRole('button', { name: 'New Student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Full name').fill(fullName)
    await page.getByLabel('Date of birth').fill('1990-05-04')
    await page.getByRole('button', { name: 'Create Student' }).click()
    await expect(page.getByText('Student created.')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Close' }).click()
    await page.reload()

    // Find the row for our new student and click Deactivate
    const studentRow = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: fullName })
    await expect(studentRow).toBeVisible({ timeout: 10_000 })
    await studentRow.getByRole('button', { name: 'Deactivate student' }).click()

    // Confirmation dialog
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await expect(page.getByRole('dialog').getByText('Deactivate student')).toBeVisible()
    await page.getByRole('button', { name: 'Deactivate' }).click()

    // Success toast
    await expect(page.getByText('Student deactivated')).toBeVisible({ timeout: 10_000 })

    // Status text in the row should change to Inactive after reload
    await page.reload()
    const updatedRow = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: fullName })
    await expect(updatedRow.getByText('Inactive')).toBeVisible({ timeout: 10_000 })
  })

  // ── Section 6: Reactivate student ──────────────────────────────────────────

  test('reactivates an inactive student and verifies Active status', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()

    const email = uniqueEmail()
    const fullName = `E2E Reactivate ${Date.now()}`

    // Create and immediately deactivate via DB helper to set up test state.
    // Derive the org from the logged-in admin rather than hardcoding the slug.
    const admin = getAdminClient()
    const orgId = await getAdminOrganizationId()

    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email,
      password: 'TempPass123!',
      email_confirm: true,
    })
    if (authError) throw new Error(`reactivate test setup auth: ${authError.message}`)
    const userId = authData.user.id

    const { error: insertError } = await admin.from('users').insert({
      id: userId,
      organization_id: orgId,
      email,
      full_name: fullName,
      role: 'student',
      ...TEST_IDENTITY,
      deleted_at: new Date().toISOString(),
    })
    if (insertError) throw new Error(`reactivate test setup insert: ${insertError.message}`)

    // Deactivation bans the auth user (ban_duration '876600h') in addition to the
    // deleted_at row — mirror that here so the test exercises the UNBAN path on
    // reactivation, not just the DB restore.
    const { error: banErr } = await admin.auth.admin.updateUserById(userId, {
      ban_duration: '876600h',
    })
    if (banErr) throw new Error(`reactivate test setup ban: ${banErr.message}`)

    // Confirm the ban took effect, so the post-reactivation unban assertion is not vacuous.
    const { data: bannedCheck, error: banCheckErr } = await admin.auth.admin.getUserById(userId)
    if (banCheckErr) throw new Error(`reactivate test setup getUserById: ${banCheckErr.message}`)
    // user is non-null here: getUserById only nulls `user` on the error branch (thrown above).
    expect(bannedCheck.user.banned_until ?? null).not.toBeNull()

    // Navigate to the page and filter by inactive to find the student
    await page.goto('/app/admin/students?status=inactive')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()

    const studentRow = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: fullName })
    await expect(studentRow).toBeVisible({ timeout: 10_000 })
    await studentRow.getByRole('button', { name: 'Reactivate student' }).click()

    // Confirmation dialog
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await expect(page.getByRole('dialog').getByText('Reactivate student')).toBeVisible()
    await page.getByRole('button', { name: 'Reactivate' }).click()

    // Success toast
    await expect(page.getByText('Student reactivated')).toBeVisible({ timeout: 10_000 })

    // Should no longer appear in inactive-only view after reload
    await page.reload()
    await expect(
      page.getByTestId('tabpanel-students').locator('tbody tr').filter({ hasText: fullName }),
    ).toHaveCount(0, {
      timeout: 10_000,
    })

    // Confirm Active status in the all-students view
    await page.goto('/app/admin/students')
    const restoredRow = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: fullName })
    await expect(restoredRow.getByText('Active', { exact: true })).toBeVisible({ timeout: 10_000 })

    // Reactivation must also UNBAN the auth user, not just clear deleted_at. Without
    // this check the test would pass even if reactivation stopped unbanning accounts.
    const { data: reactivatedAuth, error: getErr } = await admin.auth.admin.getUserById(userId)
    if (getErr) throw new Error(`reactivate test verify getUserById: ${getErr.message}`)
    expect(reactivatedAuth.user.banned_until ?? null).toBeNull()
  })
})

// ── Section 7: Login instructions ─────────────────────────────────────────────
//
// CI runs `pnpm start` without RESEND_API_KEY, so a real send fails there —
// these specs assert only the not-sent state, the confirm wording, and Cancel;
// they never click Confirm (which would dispatch the real Server Action).

test.describe('Admin Student Management — Login Instructions', () => {
  test.afterEach(async () => {
    await cleanupE2eStudents()
  })

  test('shows "Not sent yet" for a new student and Send opens a confirmation', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()

    const email = uniqueEmail()
    const fullName = `E2E LoginInstr ${Date.now()}`

    // Create a dedicated student
    await page.getByRole('button', { name: 'New Student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Full name').fill(fullName)
    await page.getByLabel('Date of birth').fill('1990-05-04')
    await page.getByRole('button', { name: 'Create Student' }).click()
    await expect(page.getByText('Student created.')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Close' }).click()
    await page.reload()

    // Find our student's row: it has never been sent login instructions
    const studentRow = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: fullName })
    await expect(studentRow).toBeVisible({ timeout: 10_000 })
    await expect(studentRow.getByText('Not sent yet')).toBeVisible()

    // Send opens an inline confirmation naming the student
    await studentRow.getByRole('button', { name: 'Send' }).click()
    await expect(
      studentRow.getByText(
        `Email ${fullName} a link to set their password? The link works once, for 1 hour.`,
      ),
    ).toBeVisible()

    // Cancel dismisses the confirmation without sending
    await studentRow.getByRole('button', { name: 'Cancel' }).click()
    await expect(studentRow.getByRole('button', { name: 'Send' })).toBeVisible()
  })

  test('offers to send login instructions from the post-create panel', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()

    const email = uniqueEmail()
    const fullName = `E2E PostCreate ${Date.now()}`

    await page.getByRole('button', { name: 'New Student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Full name').fill(fullName)
    await page.getByLabel('Date of birth').fill('1990-05-04')
    await page.getByRole('button', { name: 'Create Student' }).click()
    await expect(page.getByText('Student created.')).toBeVisible({ timeout: 10_000 })

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Send login instructions' }).click()
    await expect(
      dialog.getByText(
        `Email ${fullName} a link to set their password? The link works once, for 1 hour.`,
      ),
    ).toBeVisible()

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog.getByRole('button', { name: 'Send login instructions' })).toBeVisible()

    await dialog.getByRole('button', { name: 'Close' }).click()
  })
})

// ── Section 8: Filters ────────────────────────────────────────────────────────

test.describe('Admin Student Management — Filters', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()
  })

  test('status=active filter shows only active students', async ({ page }) => {
    await page.goto('/app/admin/students?status=active')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()
    await expect(page.getByText(/^\d+ users?$/)).toBeVisible()
    // All visible statuses should be "Active"
    const rows = page.getByTestId('tabpanel-students').locator('tbody tr')
    const count = await rows.count()
    if (count > 0) {
      for (let i = 0; i < count; i++) {
        await expect(rows.nth(i).getByText('Active', { exact: true })).toBeVisible()
      }
    }
  })

  test('status=inactive filter shows only inactive students', async ({ page }) => {
    await page.goto('/app/admin/students?status=inactive')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()
    await expect(page.getByText(/^\d+ users?$/)).toBeVisible()
    const rows = page.getByTestId('tabpanel-students').locator('tbody tr')
    const count = await rows.count()
    // Either shows inactive students or empty state
    if (count === 0) {
      await expect(page.getByText('No students found')).toBeVisible()
    } else {
      for (let i = 0; i < count; i++) {
        await expect(rows.nth(i).getByText('Inactive')).toBeVisible()
      }
    }
  })

  test('role=student filter shows only student-role users', async ({ page }) => {
    await page.goto('/app/admin/students?role=student')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()
    await expect(page.getByText(/^\d+ users?$/)).toBeVisible()
    const rows = page.getByTestId('tabpanel-students').locator('tbody tr')
    const count = await rows.count()
    if (count > 0) {
      for (let i = 0; i < count; i++) {
        // Check the role specifically (fourth column)
        const roleCell = rows.nth(i).locator('td').nth(3)
        await expect(roleCell.getByText('student')).toBeVisible()
      }
    }
  })

  test('search filter narrows results by name/email', async ({ page }) => {
    await page.goto('/app/admin/students?search=admin')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()
    await expect(page.getByText(/^\d+ users?$/)).toBeVisible()
    const rows = page.getByTestId('tabpanel-students').locator('tbody tr')
    const count = await rows.count()
    expect(count).toBeGreaterThan(0)
    // Every visible row should contain "admin" somewhere
    for (let i = 0; i < count; i++) {
      const rowText = await rows.nth(i).textContent()
      expect(rowText?.toLowerCase()).toContain('admin')
    }
  })

  test('Clear button is visible and clickable when filters are applied', async ({ page }) => {
    await page.goto('/app/admin/students?status=active')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()

    const clearBtn = page.getByRole('button', { name: 'Clear' })
    await expect(clearBtn).toBeVisible()
    await clearBtn.click()
    // After clear, page should reload showing all users (no filter applied)
    await expect(page.getByText(/\d+ users?/).first()).toBeVisible({ timeout: 10_000 })
  })

  test('shows empty state when search matches no students', async ({ page }) => {
    const searchInput = page.getByPlaceholder('Search students...')
    await searchInput.fill('xyznonexistent12345abc')
    await page.waitForURL(/search=xyznonexistent12345abc/, { timeout: 5_000 })

    await expect(
      page.getByText('No students found. Adjust filters or create a new student.'),
    ).toBeVisible({ timeout: 5_000 })
  })

  test.describe('pending navigation', () => {
    // The list request is held until the test releases it.
    let release: () => void
    test.beforeEach(async ({ page }) => {
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route('**/*', async (route) => {
        if (route.request().headers().rsc) await held
        await route.continue()
      })
    })
    test.afterEach(async ({ page }) => {
      release()
      await page.unrouteAll({ behavior: 'wait' })
    })

    test('keeps the search when Groups is opened before the list has refreshed', async ({
      page,
    }) => {
      const rows = page.getByTestId('tabpanel-students').locator('tbody tr')
      const noStudents = page.getByText(
        'No students found. Adjust filters or create a new student.',
      )
      // There is a list to filter.
      await expect(rows.first()).toBeVisible()
      await expect(noStudents).toBeHidden()

      await page.getByPlaceholder('Search students...').fill('xyznonexistent2178')
      await expect(page).toHaveURL(/search=xyznonexistent2178/)
      await expect(noStudents).toBeHidden()
      await page.getByRole('tab', { name: 'Groups' }).click()

      // The list has not refreshed: its request is still held.
      await expect(page.getByRole('tab', { name: 'Groups' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await expect(page).toHaveURL(/tab=groups/)
      await expect(page).toHaveURL(/search=xyznonexistent2178/)

      release()
      await page.getByRole('tab', { name: 'Students' }).click()
      await expect(noStudents).toBeVisible({ timeout: 10_000 })
    })
  })
})

// ── Section 9: Non-admin access ───────────────────────────────────────────────
//
// `requireAdmin()` (admin layout + every admin page) bounces authenticated non-admin
// users to the student dashboard; the proxy redirects unauthenticated users to '/'.
// Both are covered here:
//
//  a) Unauthenticated → redirect to '/' — tested by clearing this context's
//     cookies, since this project's storage state is the admin's.
//
//  b) Authenticated student → bounced to /app/dashboard — tested below in a fresh
//     browser context that performs its own student login. The internal-exam student fixture is
//     deliberately not reused; it belongs to the internal-exam specs.
//     e2e/redteam/header-validation.spec.ts covers the response-header dimension.

test.describe('Admin Student Management — Access Control', () => {
  test('unauthenticated request to /app/admin/students redirects to login', async ({ page }) => {
    // Clear the admin session cookies to simulate an unauthenticated browser
    await page.context().clearCookies()

    await page.goto('/app/admin/students')
    await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 })
    expect(new URL(page.url()).searchParams.get('next')).toBe('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'LMS Plus' })).toBeVisible()
  })

  test('authenticated student is bounced to the dashboard from /app/admin/students', async ({
    browser,
  }) => {
    // Sign in as a student in a fresh browser context (no inherited storage state).
    // The student is provisioned by the `setup` project (a declared dependency of
    // admin-e2e) — deliberately NOT by an ensureTestUser() call here, which resets
    // that account's password on drift and revokes the session saved to e2e/.auth/user.json.
    // Under a full `pnpm e2e` run the password in force here is the one
    // settings.spec.ts's afterAll restored, not the one `setup` wrote — look there
    // first if this ever fails on wrong credentials.

    const studentContext = await browser.newContext({ storageState: undefined })
    const page = await studentContext.newPage()

    // Perform the login flow to get a valid student session
    await page.goto('/')
    await expect(page.getByLabel('Email address')).toBeVisible({ timeout: 10_000 })
    await page.getByLabel('Email address').fill(TEST_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL('**/app/dashboard', { timeout: 15_000 })

    // Now attempt to access an admin route. page.goto follows the redirect, so
    // assert where the student LANDS rather than a raw status — same pattern as
    // the unauthenticated test above.
    //
    // This asserts the end-to-end property (a student never sees an admin page and
    // is not stranded on a 404), NOT which layer enforced it: the admin layout and
    // each admin page both call requireAdmin(), which bounces to /app/dashboard.
    // header-validation.spec.ts asserts the admin markup never reaches the student.
    await page.goto('/app/admin/students')
    await expect(page).toHaveURL('/app/dashboard', { timeout: 10_000 })
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()

    await studentContext.close()
  })
})

// ── Section 7: Course enrolments ─────────────────────────────────────────────

test.describe('Admin Student Management — Courses', () => {
  test.afterEach(async () => {
    await cleanupE2eStudents()
  })

  test('creates a student with VFR RT only, then adds ATPL via edit', async ({ page }) => {
    await page.goto('/app/admin/students')
    await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Courses' })).toBeVisible()

    const email = uniqueEmail()
    const fullName = `E2E Courses ${Date.now()}`

    await page.getByRole('button', { name: 'New Student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Full name').fill(fullName)
    await page.getByLabel('Date of birth').fill('1990-05-04')
    await page.getByRole('checkbox', { name: 'VFR RT' }).click()
    await page.getByRole('button', { name: 'Create Student' }).click()
    await expect(page.getByText('Student created.')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Close' }).click()
    await page.reload()

    const row = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: fullName })
    await expect(row).toBeVisible({ timeout: 10_000 })
    await expect(row.getByText(/\bRT\b/)).toBeVisible()
    await expect(row.getByText(/\bPPL\b/)).toHaveCount(0)
    await expect(row.getByText(/\bATPL\b/)).toHaveCount(0)

    await row.getByRole('button', { name: 'Edit student' }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    await expect(page.getByRole('checkbox', { name: 'VFR RT' })).toBeChecked()
    await page.getByRole('checkbox', { name: 'ATPL(A)' }).click()
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByText('Student updated')).toBeVisible({ timeout: 10_000 })

    await page.reload()
    const updated = page
      .getByTestId('tabpanel-students')
      .locator('tbody tr')
      .filter({ hasText: fullName })
    await expect(updated.getByText(/\bRT\b/)).toBeVisible({ timeout: 10_000 })
    await expect(updated.getByText(/\bATPL\b/)).toBeVisible()
  })
})
