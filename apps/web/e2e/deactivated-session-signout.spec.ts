import { expect, test } from '@playwright/test'
import {
  ensureLoginTestUser,
  getAdminClient,
  LOGIN_TEST_EMAIL,
  LOGIN_TEST_PASSWORD,
} from './helpers/supabase'

test.use({
  storageState: { cookies: [], origins: [] },
  viewport: { width: 1280, height: 800 },
})

const INACTIVE_COPY =
  'Your account has been deactivated. Please contact your flight school administrator.'
const SUPABASE_COOKIE_PREFIX = 'sb-'

async function restoreUser(admin: ReturnType<typeof getAdminClient>, id: string) {
  const errors: string[] = []
  const { error: banErr } = await admin.auth.admin.updateUserById(id, { ban_duration: 'none' })
  if (banErr) errors.push(`unban: ${banErr.message}`)
  const { data: restored, error: delErr } = await admin
    .from('users')
    .update({ deleted_at: null })
    .eq('id', id)
    .select('id')
  if (delErr) errors.push(`reactivate: ${delErr.message}`)
  else if (!restored?.length) errors.push('reactivate: no row')
  if (errors.length > 0) throw new Error(errors.join('; '))
}

test('a deactivated student is signed out without a message, also after a new sign-in', async ({
  page,
}) => {
  await ensureLoginTestUser()
  const admin = getAdminClient()
  const { data: row, error: rowErr } = await admin
    .from('users')
    .select('id')
    .eq('email', LOGIN_TEST_EMAIL)
    .single()
  if (rowErr) throw new Error(`lookup login user: ${rowErr.message}`)
  await restoreUser(admin, row.id)

  const signIn = async () => {
    await page.getByLabel('Email address').fill(LOGIN_TEST_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(LOGIN_TEST_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
  }
  const expectSignedOut = async () => {
    await expect(page).toHaveURL(/\/(\?.*)?$/, { timeout: 15_000 })
    expect(new URL(page.url()).searchParams.get('error')).toBeNull()
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByText(INACTIVE_COPY)).toHaveCount(0)
    const cookies = await page.context().cookies()
    expect(cookies.filter((c) => c.name.startsWith(SUPABASE_COOKIE_PREFIX))).toEqual([])
  }

  try {
    await page.goto('/')
    await signIn()
    await page.waitForURL('**/app/dashboard', { timeout: 15_000 })

    const { data: deactivated, error: delErr } = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', row.id)
      .select('id')
    if (delErr) throw new Error(`deactivate: ${delErr.message}`)
    if (!deactivated?.length) throw new Error('deactivate: no row')

    await page.goto('/app/dashboard')
    await expectSignedOut()

    const signedOut = page.waitForResponse((r) => new URL(r.url()).pathname === '/auth/signout')
    await signIn()
    await signedOut
    await expectSignedOut()
  } finally {
    await restoreUser(admin, row.id)
  }
})
