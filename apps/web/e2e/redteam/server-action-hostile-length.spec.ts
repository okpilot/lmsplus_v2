/**
 * Red Team Spec: setPasswordFromLink Server Action with a hostile `length` (#2283) — Vector TW
 *
 * A caller with no session replays the action with a password that is an object. Its `length`
 * cannot become a primitive value, so a comparison with it throws a TypeError. The input check
 * must refuse the value: status 200 and an error result, not a server error.
 *
 * CONTROL: the comparison that the check must not do throws for each length value. The same
 * request with a short password and with a well-formed password reaches the length check and the
 * link check.
 *
 * The token is not a real one, so the spec writes no rows.
 *
 * Status: Expected to PASS.
 */

import { type APIRequestContext, expect, type Page, test } from '@playwright/test'
import { LINK_INVALID_MESSAGE } from '../../lib/auth/set-password-link'
import { buildReplayHeaders, watchServerActions } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const PAGE_URL = `${BASE_URL}/auth/set-password`
const UNKNOWN_TOKEN = 'ab'.repeat(32)
const ACTION_HEADERS = { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8' }

const HOSTILE = { toString: 1, valueOf: 1 }
const HOSTILE_LENGTHS: unknown[] = [HOSTILE, [HOSTILE], [[HOSTILE]]]

async function readActionId(page: Page): Promise<string> {
  const watch = watchServerActions(page)
  await page.goto(`${PAGE_URL}?token_hash=${UNKNOWN_TOKEN}&type=recovery`)
  await expect(page.locator('input[type="password"]').first()).toBeVisible({ timeout: 15_000 })
  await expect
    .poll(async () => (await watch.settle()).has('setPasswordFromLink'), { timeout: 15_000 })
    .toBe(true)
  const id = (await watch.settle()).get('setPasswordFromLink')
  if (!id) throw new Error('setPasswordFromLink action not found')
  return id
}

async function submitPassword(request: APIRequestContext, id: string, password: unknown) {
  const res = await request.post(PAGE_URL, {
    headers: buildReplayHeaders(ACTION_HEADERS, id, BASE_URL),
    data: JSON.stringify([
      { password, confirmPassword: 'x', tokenHash: UNKNOWN_TOKEN, type: 'recovery' },
    ]),
    maxRedirects: 0,
  })
  return { status: res.status(), body: await res.text() }
}

test.describe('Red Team: Server Action input with a hostile length (TW)', () => {
  test.setTimeout(120_000)
  test.use({ storageState: { cookies: [], origins: [] } })

  test('TW: a password with a hostile length is refused and does not cause a server error', async ({
    page,
    request,
  }) => {
    const id = await readActionId(page)

    // CONTROL: the request reaches the length check, and a well-formed one the link check.
    const short = await submitPassword(request, id, 'abc')
    expect(short.status).toBe(200)
    expect(short.body).toContain('Password must be at least 6 characters')
    const wellFormed = await request.post(PAGE_URL, {
      headers: buildReplayHeaders(ACTION_HEADERS, id, BASE_URL),
      data: JSON.stringify([
        {
          password: 'long-enough-1',
          confirmPassword: 'long-enough-1',
          tokenHash: UNKNOWN_TOKEN,
          type: 'recovery',
        },
      ]),
      maxRedirects: 0,
    })
    expect(wellFormed.status()).toBe(200)
    expect(await wellFormed.text()).toContain(LINK_INVALID_MESSAGE)

    for (const length of HOSTILE_LENGTHS) {
      const sent = JSON.stringify(length)
      // CONTROL: after JSON, a comparison with this length still throws.
      expect(() => JSON.parse(sent) >= 6, sent).toThrow(TypeError)

      for (const password of [{ length }, { length, size: length }]) {
        const res = await submitPassword(request, id, password)
        expect(res.status, JSON.stringify(password)).toBe(200)
        expect(res.body).toContain('"success":false')
        expect(res.body).toContain('expected string')
        expect(res.body).not.toContain('Password must be at least 6 characters')
        expect(res.body).not.toContain('TypeError')
      }
    }
  })
})
