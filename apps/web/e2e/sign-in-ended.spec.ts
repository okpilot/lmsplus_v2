import { expect, type Page, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import {
  ensureInstructorTestUser,
  INSTRUCTOR_TEST_EMAIL,
  INSTRUCTOR_TEST_PASSWORD,
} from './helpers/instructor-supabase'
import { ensureLoginTestUser, LOGIN_TEST_EMAIL, LOGIN_TEST_PASSWORD } from './helpers/supabase'

test.use({ storageState: { cookies: [], origins: [] } })

type Person = { email: string; password: string; landing: string }

const STUDENT = {
  email: LOGIN_TEST_EMAIL,
  password: LOGIN_TEST_PASSWORD,
  landing: '/app/dashboard',
}
const INSTRUCTOR = {
  email: INSTRUCTOR_TEST_EMAIL,
  password: INSTRUCTOR_TEST_PASSWORD,
  landing: '/app/invigilation',
}

async function signIn(page: Page, { email, password, landing }: Person) {
  await page.goto('/')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL(`**${landing}`, { timeout: 15_000 })
}

/** Ends every sign-in of the person except a new one, as a sign-out elsewhere does. */
async function endOtherSignIns({ email, password }: Person) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) throw new Error('local Supabase address and anon key are required')
  const client = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`second sign-in: ${error.message}`)
  const { error: signOutError } = await client.auth.signOut({ scope: 'others' })
  if (signOutError) throw new Error(`end other sign-ins: ${signOutError.message}`)
}

async function expectSignedOutOnStartPage(page: Page, path: string) {
  // A redirect loop makes `goto` itself fail.
  await page.goto(path)
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible({ timeout: 15_000 })
  const address = new URL(page.url())
  expect(address.pathname).toBe('/')
  expect(address.searchParams.get('error')).toBeNull()
  const cookies = await page.context().cookies()
  expect(cookies.filter((c) => c.name.startsWith('sb-'))).toEqual([])
}

test('a person whose sign-in has ended is signed out to the start page', async ({ page }) => {
  test.setTimeout(120_000)
  await ensureLoginTestUser()
  await ensureInstructorTestUser()

  await test.step('from a page of the app', async () => {
    await signIn(page, STUDENT)
    await endOtherSignIns(STUDENT)
    await expectSignedOutOnStartPage(page, '/app/dashboard')
  })

  await test.step('from a menu link in an open tab', async () => {
    await signIn(page, STUDENT)
    await endOtherSignIns(STUDENT)
    await page.getByRole('link', { name: 'Reports', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible({ timeout: 15_000 })
    const address = new URL(page.url())
    expect(address.pathname).toBe('/')
    expect(address.searchParams.get('error')).toBeNull()
    const cookies = await page.context().cookies()
    expect(cookies.filter((c) => c.name.startsWith('sb-'))).toEqual([])
  })

  await test.step('from a staff page', async () => {
    await signIn(page, INSTRUCTOR)
    await endOtherSignIns(INSTRUCTOR)
    await expectSignedOutOnStartPage(page, '/app/invigilation')
  })

  await test.step('without a current consent cookie', async () => {
    await signIn(page, STUDENT)
    const session = (await page.context().cookies()).filter((c) => c.name.startsWith('sb-'))
    await page.context().clearCookies()
    await page.context().addCookies(session)
    await endOtherSignIns(STUDENT)
    await expectSignedOutOnStartPage(page, '/app/dashboard')
  })
})
