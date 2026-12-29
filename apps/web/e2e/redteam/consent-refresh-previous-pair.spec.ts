/**
 * Red Team Spec: /auth/consent-refresh for a person with only the previous consent (#2343) — UA, UB, UC
 *
 * UA (cookie-state): the caller sends the previous-pair cookie and a `next` that looks like the page
 *     of a running quiz. Expected: /consent and no new cookie, on GET and POST.
 *     CONTROL: the real pages of a running quiz or exam go on, and the proxy lets them pass.
 * UB (auth-bypass): a person with no consent sends a forged cookie, bound to the own id, with a
 *     `next` that a new notice must not interrupt. Expected: /consent and no cookie.
 *     CONTROL: the same request goes on when the previous pair is in the database.
 * UC (idor): only the caller's own open internal exam moves the refused request to
 *     /app/exam-running, and a hostile `next` does not change that target.
 *     CONTROL: with another student's open exam the request goes to /consent.
 */

import { type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import {
  acceptOnlyPreviousDocuments,
  ensureNoConsentUser,
  removeNoConsentUser,
} from '../helpers/no-consent-user'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'
import { signInViaForm } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const TAG = 'redteam-consent-refresh'
const STU = {
  email: `${TAG}@lmsplus.local`,
  password: `${TAG}-2026!`,
  fullName: 'Red Team Refresh',
}
const PREVIOUS = { tos: 'v1.0', privacy: 'v1.0' }
const LIVE_PAGE = '/app/quiz/session'
const RUNNING_PAGES = [
  LIVE_PAGE,
  '/app/exam-running',
  '/app/invigilation/00000000-0000-4000-a000-0000000000b1',
]
const LOOKALIKES = [
  '/app/quiz/sessions',
  '/app/quiz/session/../../settings',
  '/app/quiz/session/%2e%2e/%2e%2e/settings',
  '/app/QUIZ/session',
  '/app//quiz/session',
  '/app/settings?next=/app/quiz/session',
  '/app/settings#/app/quiz/session',
  '/app/exam-running/',
  '/app/exam-running/x',
  '/app/invigilation',
  '/app/invigilation/',
  '//evil.example/app/quiz/session',
  'https://evil.example/app/quiz/session',
  '/\\evil.example/app/quiz/session',
]

type Method = 'GET' | 'POST'
type Answer = { status: number; origin: string; path: string; cookie: string | null }

test.describe('Red Team: consent refresh with only the previous consent (UA, UB, UC)', () => {
  test.setTimeout(120_000)

  let exam: LiveExamContext
  let own: LiveExamContext
  let student: BrowserContext

  async function plant(value: string): Promise<void> {
    await student.addCookies([{ name: CONSENT_COOKIE, value, url: BASE_URL }])
  }

  /** Sends one request to the refresh route with `cookie` planted; does not follow the answer. */
  async function refresh(method: Method, next: string, cookie: string): Promise<Answer> {
    await plant(cookie)
    const res = await student.request.fetch(
      `/auth/consent-refresh?next=${encodeURIComponent(next)}`,
      { method, maxRedirects: 0 },
    )
    const location = new URL(res.headers().location ?? 'about:blank', BASE_URL)
    const set = res
      .headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => h.value.split(';', 1).join(''))
      .find((pair) => pair.startsWith(`${CONSENT_COOKIE}=`))
    return {
      status: res.status(),
      origin: location.origin,
      path: location.pathname,
      cookie: set ? decodeURIComponent(set.slice(CONSENT_COOKIE.length + 1)) : null,
    }
  }

  const answer = (path: string, cookie: string | null = null): Answer => ({
    status: 307,
    origin: BASE_URL,
    path,
    cookie,
  })

  test.beforeAll(async ({ browser }) => {
    exam = await setupLiveExamContext()
    own = { ...exam, studentId: await ensureNoConsentUser(STU) }
    await clearOpenSessions(exam.admin, own.studentId, TAG)
    student = await browser.newContext({ storageState: undefined, baseURL: BASE_URL })
    const page = await student.newPage()
    await signInViaForm(page, STU)
    // An open page loads links in the background; such a load can set the cookie again.
    await page.close()
  })

  test.beforeEach(async () => {
    await clearOpenSessions(exam.admin, exam.studentId, TAG)
    await acceptOnlyPreviousDocuments(exam.admin, own.studentId)
  })

  test.afterEach(async () => {
    await cleanupLiveExamFixtures(exam.admin, own.studentId)
  })

  test.afterAll(async () => {
    await student?.close()
    await removeNoConsentUser(STU.email)
  })

  test('UA: a page that only looks like a running quiz does not skip the notice', async () => {
    const previous = buildConsentCookieValue(own.studentId, PREVIOUS)
    for (const method of ['GET', 'POST'] as const) {
      // CONTROL: the real pages go on with the previous pair, never with the current one.
      for (const next of RUNNING_PAGES) {
        expect(await refresh(method, next, previous), `${method} ${next}`).toEqual(
          answer(next, previous),
        )
        const page = await student.request.fetch(next, { method, maxRedirects: 0 })
        expect(page.headers().location ?? '', `proxy ${method} ${next}`).not.toContain('consent')
      }
      for (const next of LOOKALIKES) {
        expect(await refresh(method, next, previous), `${method} ${next}`).toEqual(
          answer('/consent'),
        )
      }
    }
  })

  test('UB: a forged cookie of a person with no consent does not go on', async () => {
    const previous = buildConsentCookieValue(own.studentId, PREVIOUS)
    const forged = [previous, buildConsentCookieValue(own.studentId)]
    // CONTROL: the same requests go on while the previous pair is in the database.
    for (const cookie of forged) {
      expect(await refresh('GET', LIVE_PAGE, cookie)).toEqual(answer(LIVE_PAGE, previous))
    }

    await removeConsents()
    for (const cookie of forged) {
      for (const next of RUNNING_PAGES) {
        for (const method of ['GET', 'POST'] as const) {
          expect(await refresh(method, next, cookie), `${method} ${next} ${cookie}`).toEqual(
            answer('/consent'),
          )
        }
      }
    }
  })

  test('UC: only the own open internal exam comes before the notice', async () => {
    const previous = buildConsentCookieValue(own.studentId, PREVIOUS)
    const targets = ['/app/settings', '//evil.example/app', 'https://evil.example/app']

    // CONTROL: another student has an open internal exam, the caller has none.
    await insertOpenSession(exam, 'internal_exam')
    for (const next of targets) {
      expect(await refresh('GET', next, previous), `other ${next}`).toEqual(answer('/consent'))
    }

    await insertOpenSession(own, 'internal_exam')
    for (const next of targets) {
      expect(await refresh('GET', next, previous), `own ${next}`).toEqual(
        answer('/app/exam-running'),
      )
      expect(await refresh('POST', next, previous), `own POST ${next}`).toEqual(answer('/consent'))
    }
    // The staff areas are not looked up: they end on the notice, not on a staff page.
    for (const next of ['/app/admin/students', '/app/invigilation']) {
      expect(await refresh('GET', next, previous), next).toEqual(answer('/consent'))
    }
  })

  /** Removes the consent rows without a password reset, which would end the session. */
  async function removeConsents(): Promise<void> {
    const { data, error } = await exam.admin
      .from('user_consents')
      .delete()
      .eq('user_id', own.studentId)
      .select('id')
    if (error) throw new Error(`clear consents: ${error.message}`)
    expect(data).toHaveLength(2)
  }
})
