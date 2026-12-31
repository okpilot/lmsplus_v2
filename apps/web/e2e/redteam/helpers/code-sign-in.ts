import { type Browser, type BrowserContext, expect } from '@playwright/test'
import { buildConsentCookieValue } from '../../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../../lib/consent/versions'
import { fetchRecoveryCode, resetRecoveryThrottle } from '../../helpers/recovery-code'

/**
 * A new browser context, signed in by a mailed code through the forgot-password page. It holds the
 * user's consent cookie, so that only the way of the sign-in decides the answer.
 */
export async function signInByCode(
  browser: Browser,
  user: { id: string; email: string },
): Promise<BrowserContext> {
  await resetRecoveryThrottle(user.email)
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/auth/forgot-password')
  await page.getByLabel('Email address').fill(user.email)
  await page.getByRole('button', { name: 'Send reset code' }).click()
  await expect(page.getByLabel('Reset code')).toBeVisible({ timeout: 15_000 })
  await page.getByLabel('Reset code').fill(await fetchRecoveryCode(user.email))
  await page.getByRole('button', { name: 'Verify code' }).click()
  await expect(page).toHaveURL('/auth/reset-password', { timeout: 15_000 })
  await page.close()
  await context.addCookies([
    {
      name: CONSENT_COOKIE,
      value: buildConsentCookieValue(user.id),
      domain: 'localhost',
      path: '/',
    },
  ])
  return context
}
