/**
 * Red Team Spec: over-long e-mail address in the password reset actions (#2307) — Vector UK
 *
 * A caller with no session replays `requestRecoveryCode` and `verifyRecoveryCode` with an address
 * that the form cannot be relied on to stop. An address of more than 254 characters must be
 * refused with a normal answer. The code step must keep its one answer and its minimum time, so
 * that the length check is no faster way out.
 *
 * CONTROL: an address of 254 characters passes the input check of `requestRecoveryCode`.
 *
 * No account has these addresses, so the spec writes no rows.
 *
 * Status: Expected to PASS.
 */

import { type APIRequestContext, expect, test } from '@playwright/test'
import { buildReplayHeaders, watchServerActions } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const PAGE_URL = `${BASE_URL}/auth/forgot-password`
const ACTION_HEADERS = { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8' }
const VERIFY_ERROR = 'That code is invalid or has expired.'
// `VERIFY_MIN_DURATION_MS` in `app/auth/forgot-password/actions.ts`.
const VERIFY_FLOOR_MS = 1_500

// '@example.com' is 12 characters.
const EMAIL_OF_254 = `${'a'.repeat(242)}@example.com`
const TOO_LONG: Array<[string, string]> = [
  ['255 characters', `${'a'.repeat(243)}@example.com`],
  ['500,000 characters', `${'a'.repeat(499_988)}@example.com`],
  ['500,000 characters without a valid end', `${'a.'.repeat(250_000)}@`],
]

async function callAction(request: APIRequestContext, id: string, arg: Record<string, unknown>) {
  const start = Date.now()
  const res = await request.post(PAGE_URL, {
    headers: buildReplayHeaders(ACTION_HEADERS, id, BASE_URL),
    data: JSON.stringify([arg]),
    maxRedirects: 0,
  })
  const body = await res.text()
  return { status: res.status(), body, ms: Date.now() - start }
}

test.describe('Red Team: over-long address in the password reset (UK)', () => {
  test.setTimeout(120_000)
  test.use({ storageState: { cookies: [], origins: [] } })

  test('UK: an over-long address is refused, with the same code-step answer and minimum time', async ({
    page,
    request,
  }) => {
    const watch = watchServerActions(page)
    await page.goto(PAGE_URL)
    await expect(page.getByLabel('Email address')).toBeVisible({ timeout: 15_000 })
    await expect
      .poll(async () => (await watch.settle()).has('verifyRecoveryCode'), { timeout: 15_000 })
      .toBe(true)
    const ids = await watch.settle()
    const requestId = ids.get('requestRecoveryCode')
    const verifyId = ids.get('verifyRecoveryCode')
    if (!requestId || !verifyId) throw new Error('password reset actions not found')

    // CONTROL: 254 characters pass the input check.
    const allowed = await callAction(request, requestId, { email: EMAIL_OF_254 })
    expect(allowed.status).toBe(200)
    expect(allowed.body).toContain('"ok":true')

    for (const [label, email] of TOO_LONG) {
      const asked = await callAction(request, requestId, { email })
      expect(asked.status, label).toBe(200)
      expect(asked.body, label).toContain('"ok":false')
      expect(asked.body, label).toContain('Invalid email')

      const verified = await callAction(request, verifyId, { email, code: '123456' })
      expect(verified.status, label).toBe(200)
      expect(verified.body, label).toContain('"ok":false')
      expect(verified.body, label).toContain(VERIFY_ERROR)
      expect(verified.ms, label).toBeGreaterThanOrEqual(VERIFY_FLOOR_MS)
    }
  })
})
