/**
 * Red Team Spec: `startStudy` needs a live sign-in (#2397) — Vector UW
 *
 * The answer of the action holds the answer keys of the drawn questions. An attacker replays it
 *   1. with no sign-in, on a page outside the matcher of the request gate (Next.js forwards the call
 *      to the quiz page, where the gate or the action refuses it), and
 *   2. with the copied cookies of an ended sign-in: the token itself is not expired, so the check of
 *      the action accepts it and the database must refuse it.
 * Expected: no question comes back and no session row is written.
 * CONTROL: the same request with the live sign-in returns questions and writes a session.
 *
 * Status: Expected to PASS.
 */

import { type APIRequestContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { cleanupLinkStudents, createLinkStudent } from '../helpers/set-password-link'
import { getAdminClient } from '../helpers/supabase'
import { readAuthSession } from './helpers/force-token-refresh'
import { pickSubjectWithQuestions } from './helpers/seed-quiz'
import { buildReplayHeaders, signInViaForm, watchServerActions } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const QUIZ_PATH = '/app/quiz'
const PATH_OUTSIDE_GATE = '/auth/forgot-password'
const PASSWORD = 'rt-start-study-2026!'
const ACTION_HEADERS = { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8' }

async function openSessions(studentId: string): Promise<number> {
  const { data, error } = await getAdminClient()
    .from('quiz_sessions')
    .select('id')
    .eq('student_id', studentId)
    .is('deleted_at', null)
  if (error) throw new Error(`openSessions: ${error.message}`)
  return data.length
}

async function removeSessions(studentId: string): Promise<void> {
  const { error } = await getAdminClient()
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('student_id', studentId)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`removeSessions: ${error.message}`)
}

test.describe('Red Team: startStudy without a live sign-in (UW)', () => {
  test.setTimeout(120_000)
  test.use({ storageState: { cookies: [], origins: [] } })

  let studentId = ''

  test.afterEach(async () => {
    if (studentId) await removeSessions(studentId)
    await cleanupLinkStudents()
  })

  test('UW: no sign-in and an ended sign-in get no questions', async ({
    page,
    context,
    playwright,
  }) => {
    const admin = getAdminClient()
    const student = await createLinkStudent({ slot: 'rt-uw-start-study' })
    studentId = student.userId
    const { error } = await admin.auth.admin.updateUserById(studentId, { password: PASSWORD })
    expect(error).toBeNull()
    await removeSessions(studentId)
    const { subjectId } = await pickSubjectWithQuestions(admin, { orgId: student.orgId })

    await signInViaForm(page, { email: student.email, password: PASSWORD })
    await context.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(studentId), url: BASE_URL },
    ])
    const watch = watchServerActions(page)
    await page.goto(QUIZ_PATH)
    await expect
      .poll(async () => (await watch.settle()).has('startStudy'), { timeout: 20_000 })
      .toBe(true)
    const id = (await watch.settle()).get('startStudy') as string
    await page.close()

    const replay = async (request: APIRequestContext, path: string) => {
      const res = await request.post(`${BASE_URL}${path}`, {
        headers: buildReplayHeaders(ACTION_HEADERS, id, BASE_URL),
        data: JSON.stringify([{ subjectId, count: 1 }]),
        maxRedirects: 0,
      })
      return { status: res.status(), body: await res.text() }
    }

    // CONTROL: the live sign-in gets questions, also on the page outside the gate.
    for (const path of [QUIZ_PATH, PATH_OUTSIDE_GATE]) {
      const live = await replay(context.request, path)
      expect(live.status, path).toBe(200)
      expect(live.body, path).toContain('"success":true')
      expect(live.body, path).toContain('"questions":[{')
      expect(await openSessions(studentId), path).toBe(1)
      await removeSessions(studentId)
    }

    const anonymous = await playwright.request.newContext()
    try {
      const signedOut = await replay(anonymous, PATH_OUTSIDE_GATE)
      expect(signedOut.body).not.toContain('"success":true')
      expect(signedOut.body).not.toContain('"questions"')
      expect(await openSessions(studentId)).toBe(0)
    } finally {
      await anonymous.dispose()
    }

    const session = await readAuthSession(context)
    if (!session) throw new Error('no auth cookie')
    const ended = await admin.auth.admin.signOut(session.accessToken, 'global')
    expect(ended.error).toBeNull()
    const refused = await replay(context.request, QUIZ_PATH)
    expect(refused.status).toBe(200)
    expect(refused.body).toContain('"success":false')
    expect(refused.body).not.toContain('"questions"')
    expect(await openSessions(studentId)).toBe(0)
  })
})
