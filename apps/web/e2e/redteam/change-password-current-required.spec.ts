/**
 * Red Team Spec: changePassword Server Action (#2397) — Vectors UR, US
 *
 * UR: a caller with a live session who does not know the current password replays the action with a
 *     wrong, empty, missing or non-text value. Each call is refused and the password stays the same.
 *     CONTROL: the same request with the correct value changes the password.
 * US: a session opened on the account before the password change does not survive the change.
 *     CONTROL: before the change, that session refreshes.
 *
 * Status: Expected to PASS.
 */

import { type APIRequestContext, expect, type Page, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { cleanupLinkStudents, createLinkStudent } from '../helpers/set-password-link'
import { getAdminClient } from '../helpers/supabase'
import { buildReplayHeaders, signInViaForm, watchServerActions } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const SETTINGS_URL = `${BASE_URL}/app/settings`
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!ANON_KEY) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')

const OLD_PASSWORD = 'rt-change-old-2026!'
const NEW_PASSWORD = 'rt-change-new-2026!'
const ACTION_HEADERS = { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8' }

function anonClient() {
  return createClient(SUPABASE_URL, ANON_KEY as string, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

async function signInErrorCode(email: string, password: string): Promise<string | null> {
  const { error } = await anonClient().auth.signInWithPassword({ email, password })
  return error ? (error.code ?? 'unknown') : null
}

async function seedStudent(slot: string): Promise<string> {
  const { userId, email } = await createLinkStudent({ slot })
  const { error } = await getAdminClient().auth.admin.updateUserById(userId, {
    password: OLD_PASSWORD,
  })
  if (error) throw new Error(`seedStudent: ${error.message}`)
  return email
}

async function readActionId(page: Page): Promise<string> {
  const watch = watchServerActions(page)
  await page.goto(SETTINGS_URL)
  await expect(page.getByLabel('Current password')).toBeVisible({ timeout: 15_000 })
  await expect
    .poll(async () => (await watch.settle()).has('changePassword'), { timeout: 15_000 })
    .toBe(true)
  const id = (await watch.settle()).get('changePassword')
  if (!id) throw new Error('changePassword action not found')
  return id
}

async function replay(request: APIRequestContext, id: string, arg: Record<string, unknown>) {
  const res = await request.post(SETTINGS_URL, {
    headers: buildReplayHeaders(ACTION_HEADERS, id, BASE_URL),
    data: JSON.stringify([arg]),
    maxRedirects: 0,
  })
  return { status: res.status(), body: await res.text() }
}

test.describe('Red Team: changePassword needs the current password (UR, US)', () => {
  test.setTimeout(120_000)
  test.use({ storageState: { cookies: [], origins: [] } })

  test.afterEach(async () => {
    await cleanupLinkStudents()
  })

  test('UR: a live session without the current password cannot change the password', async ({
    page,
  }) => {
    const email = await seedStudent('rt-ur-current-required')
    await signInViaForm(page, { email, password: OLD_PASSWORD })
    const id = await readActionId(page)

    const refused: { arg: Record<string, unknown>; message: string }[] = [
      { arg: { currentPassword: 'not-the-password' }, message: 'Current password is incorrect' },
      { arg: { currentPassword: '' }, message: 'Current password is required' },
      { arg: {}, message: 'expected string' },
      { arg: { currentPassword: { length: 9 } }, message: 'expected string' },
    ]
    for (const { arg, message } of refused) {
      const res = await replay(page.request, id, { ...arg, password: NEW_PASSWORD })
      expect(res.status, JSON.stringify(arg)).toBe(200)
      expect(res.body).toContain('"success":false')
      expect(res.body).toContain(message)
      expect(await signInErrorCode(email, NEW_PASSWORD)).toBe('invalid_credentials')
    }
    expect(await signInErrorCode(email, OLD_PASSWORD)).toBeNull()

    // CONTROL: the same request with the correct value changes the password.
    const accepted = await replay(page.request, id, {
      currentPassword: OLD_PASSWORD,
      password: NEW_PASSWORD,
    })
    expect(accepted.status).toBe(200)
    expect(accepted.body).toContain('"success":true')
    expect(await signInErrorCode(email, NEW_PASSWORD)).toBeNull()
    expect(await signInErrorCode(email, OLD_PASSWORD)).toBe('invalid_credentials')
  })

  test('US: a session opened before the password change does not survive it', async ({ page }) => {
    const email = await seedStudent('rt-us-prior-session')
    const attacker = anonClient()
    const { data: signIn, error: signInError } = await attacker.auth.signInWithPassword({
      email,
      password: OLD_PASSWORD,
    })
    expect(signInError).toBeNull()

    // CONTROL: before the change, the session refreshes and its token works.
    const { data: refreshed, error: refreshError } = await anonClient().auth.refreshSession({
      refresh_token: signIn.session?.refresh_token as string,
    })
    expect(refreshError).toBeNull()
    const session = refreshed.session
    if (!session) throw new Error('no refreshed session')
    expect((await anonClient().auth.getUser(session.access_token)).data.user?.email).toBe(email)

    await signInViaForm(page, { email, password: OLD_PASSWORD })
    const id = await readActionId(page)
    const changed = await replay(page.request, id, {
      currentPassword: OLD_PASSWORD,
      password: NEW_PASSWORD,
    })
    expect(changed.body).toContain('"success":true')

    const after = await anonClient().auth.refreshSession({ refresh_token: session.refresh_token })
    expect(after.error).not.toBeNull()
    expect(after.data.session).toBeNull()
    const stale = await anonClient().auth.getUser(session.access_token)
    expect(stale.error).not.toBeNull()
    expect(stale.data.user).toBeNull()
  })
})
