/**
 * Red Team Vector SX (sibling-guard-gap): the student replays exportMyData to find the result of a
 * voided attempt in a section of the file that no other guard covers (R-ASSESS-04, R-PRIV-03).
 *
 * Expected: no object of the file that names the voided attempt holds a result, and the answers are
 * in `voided_exam_answers` without right or wrong.
 * CONTROL: before the void the same replay lists the answers with is_correct and the score.
 */

import { type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import {
  cleanupVoidedAttemptFixture,
  setupVoidedAttemptFixture,
  type VoidedAttemptFixture,
  voidForMisconduct,
} from './helpers/voided-finished-attempt'
import { gradedAttempt, pickMcQuestions } from './helpers/voided-graded-attempt'
import { postServerAction, signInViaForm, watchServerActions } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const SETTINGS_URL = `${BASE_URL}/app/settings`
const USER = 'redteam-voided-export'

type Obj = Record<string, unknown>

/** The export payload in a Server Action response. */
function payload(body: string): Obj {
  for (const line of body.split('\n')) {
    const json = line.slice(line.indexOf(':') + 1)
    if (!json.startsWith('{"success":true')) continue
    return (JSON.parse(json) as { data: Obj }).data
  }
  throw new Error(`no export payload: ${body.slice(0, 300)}`)
}

/** Each object of the file that names the attempt, as "section.key=value" for the result keys. */
function resultsOf(data: Obj, sessionId: string): string[] {
  const found: string[] = []
  for (const [section, value] of Object.entries(data)) {
    if (!Array.isArray(value)) continue
    for (const row of value) {
      if (!JSON.stringify(row).includes(sessionId)) continue
      for (const [k, v] of Object.entries(row as Obj))
        if (/correct|score|passed|result/.test(k)) found.push(`${section}.${k}=${v}`)
      if ((row as Obj).event_type) found.push(`${section}.${(row as Obj).event_type}`)
    }
  }
  return found.sort()
}

test.describe('Red Team: own data export with a voided attempt (SX)', () => {
  test.setTimeout(180_000)
  let f: VoidedAttemptFixture
  let browserCtx: BrowserContext
  let cap: { headers: Record<string, string>; id: string }

  test.beforeAll(async ({ browser }) => {
    f = await setupVoidedAttemptFixture(USER)
    browserCtx = await browser.newContext({ storageState: undefined })
    await browserCtx.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(f.stuId), url: BASE_URL },
    ])
    const page = await browserCtx.newPage()
    await signInViaForm(page, { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` })
    const watch = watchServerActions(page)
    await page.goto(SETTINGS_URL)
    await page.getByRole('button', { name: 'Export My Data' }).click()
    await expect.poll(() => watch.headers() !== undefined, { timeout: 15_000 }).toBe(true)
    const id = (await watch.settle()).get('exportMyData')
    const headers = watch.headers()
    await page.close()
    if (!headers || !id) throw new Error('exportMyData action not captured')
    cap = { headers, id }
  })

  test.afterAll(async () => {
    await browserCtx?.close()
  })

  test.afterEach(async () => {
    await cleanupVoidedAttemptFixture(f)
  })

  test('SX: the own data export holds no result of a voided attempt', async () => {
    const [q1, q2] = await pickMcQuestions(f)
    if (!q1 || !q2) throw new Error('two questions expected')
    const { sessionId } = await gradedAttempt(f, q1, q2)
    const run = async () =>
      payload(
        await postServerAction(browserCtx.request, {
          url: SETTINGS_URL,
          headers: cap.headers,
          id: cap.id,
          origin: BASE_URL,
          arg: {},
        }),
      )

    // CONTROL: before the void the file holds the result of the attempt.
    const before = await run()
    expect(before.warnings).toEqual([])
    expect(resultsOf(before, sessionId)).toEqual([
      'audit_events.internal_exam.completed',
      'quiz_answers.is_correct=false',
      'quiz_answers.is_correct=true',
      'quiz_sessions.correct_count=1',
      'quiz_sessions.score_percentage=50',
      'student_responses.is_correct=false',
      'student_responses.is_correct=true',
    ])

    await voidForMisconduct(f, sessionId)

    const after = await run()
    expect(after.warnings).toEqual([])
    expect(resultsOf(after, sessionId)).toEqual([
      'quiz_sessions.correct_count=0',
      'quiz_sessions.score_percentage=null',
    ])
    const listed = (after.voided_exam_answers as Obj[]).filter((r) => r.session_id === sessionId)
    expect(listed.map((r) => `${r.source}:${r.question_id}`).sort()).toEqual(
      [
        `quiz_session_answers:${q1.id}`,
        `quiz_session_answers:${q2.id}`,
        `student_responses:${q1.id}`,
        `student_responses:${q2.id}`,
      ].sort(),
    )
  })
})
