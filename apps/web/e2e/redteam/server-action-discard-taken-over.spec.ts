/**
 * Red Team Spec: discardQuiz deviceId (actions/discard.ts, _discard-session.ts, #1759) — Vectors UG, UH, UI
 *
 * UG (auth-bypass): after a takeover by DEVICE_B, discardQuiz with the lost DEVICE_A, or with a
 *     hostile deviceId (null, empty, PostgREST or() text, array) → refused; the quiz stays open.
 *     CONTROL: DEVICE_B discards the same quiz.
 * UH (enumeration): discardQuiz with a deviceId on the victim's quiz answers the same as for an
 *     id that does not exist, also when another device holds the quiz.
 *     CONTROL: the same call on the attacker's own quiz gives the takeover answer.
 * UI (race): a discard by DEVICE_A against a parallel claim by DEVICE_B never deletes a quiz that
 *     DEVICE_B claimed. CONTROL: without a claim, DEVICE_A discards.
 *
 * Status: Expected to PASS.
 */

import { randomUUID } from 'node:crypto'
import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { cleanupStudentActiveSessions, getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_DISCARD_DEVICE_MARKER } from './helpers/seed-markers'
import {
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedRedTeamUsers,
  VICTIM_EMAIL,
} from './helpers/seed-users'
import { postServerAction, signInViaForm, watchServerActions } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const SESSION_PATH = '/app/quiz/session'
const DEVICE_A = '00000000-0000-4000-8000-0000000000d1'
const DEVICE_B = '00000000-0000-4000-8000-0000000000d2'
const TAKEN_OVER = 'This quiz is open in another tab or device'
const NOT_FOUND = 'Session not found or already discarded'
const RACE_ROUNDS = 20

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>
type Captured = { headers: Record<string, string>; id: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

test.describe('Red Team: discardQuiz after a takeover (UG, UH, UI)', () => {
  test.setTimeout(120_000)

  let admin: ReturnType<typeof getAdminClient>
  let orgId: string
  let victimUserId: string
  let attackerUserId: string
  let q1: string
  let q2: string
  let attacker: Client
  let ctx: BrowserContext
  let cap: Captured

  const seedSession = async (opts: { studentId: string; device: string | null }) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: opts.studentId,
        mode: 'mock_exam',
        total_questions: 2,
        time_limit_seconds: 3600,
        active_device_id: opts.device,
        config: { question_ids: [q1, q2], e2e_marker: E2E_REDTEAM_DISCARD_DEVICE_MARKER },
      })
      .select('id')
      .single()
    if (error || !isRecord(data) || typeof data.id !== 'string')
      throw new Error(`seedSession: ${error?.message ?? 'bad shape'}`)
    return data.id
  }

  const readSession = async (id: string) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('active_device_id, ended_at, deleted_at')
      .eq('id', id)
      .single()
    if (error || !data) throw new Error(`readSession: ${error?.message}`)
    return data
  }

  const claim = (sessionId: string, deviceId: string) =>
    attacker.rpc('claim_quiz_session', { p_session_id: sessionId, p_device_id: deviceId })

  /** `reads` moves the claim across the read and the write of the parallel discard. */
  const claimAfterReads = async (sessionId: string, reads: number) => {
    for (let i = 0; i < reads; i++) await readSession(sessionId)
    return claim(sessionId, DEVICE_B)
  }

  const invoke = (arg: Record<string, unknown>) =>
    postServerAction(ctx.request, {
      url: `${BASE_URL}${SESSION_PATH}`,
      headers: cap.headers,
      id: cap.id,
      origin: BASE_URL,
      arg,
    })

  /** The error text of the action's answer; undefined when it has none. */
  const errorOf = (res: string) => /"success":false,"error":"([^"]*)"/.exec(res)?.[1]

  const loadQuestionIds = async (): Promise<[string, string]> => {
    const { data, error } = await admin
      .from('questions')
      .select('id')
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .order('id')
      .limit(2)
    if (error) throw new Error(`beforeAll questions: ${error.message}`)
    const [a, b] = (data ?? []).map((r) => r.id)
    if (typeof a !== 'string' || !a || typeof b !== 'string' || !b)
      throw new Error('need 2 active MC questions with string ids')
    return [a, b]
  }

  /** Signs the attacker in, opens their own session and reads the discardQuiz action off it. */
  const captureDiscardAction = async (browser: Browser) => {
    await cleanupStudentActiveSessions(ATTACKER_EMAIL)
    const sessionId = await seedSession({ studentId: attackerUserId, device: null })
    expect((await claim(sessionId, DEVICE_A)).error).toBeNull()
    ctx = await browser.newContext({ storageState: undefined })
    await ctx.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(attackerUserId), url: BASE_URL },
    ])
    const page = await ctx.newPage()
    await signInViaForm(page, { email: ATTACKER_EMAIL, password: ATTACKER_PASSWORD })
    const watch = watchServerActions(page)
    await page.goto(`${SESSION_PATH}/${sessionId}`)
    await expect(page.getByText(/Question 1 of 2/)).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => watch.headers() !== undefined, { timeout: 10_000 }).toBe(true)
    const ids = await watch.settle()
    await page.close()
    const id = ids.get('discardQuiz')
    const headers = watch.headers()
    if (!headers || !id) throw new Error('discardQuiz action not captured')
    cap = { headers, id }
  }

  test.beforeAll(async ({ browser }) => {
    admin = getAdminClient()
    const seed = await seedRedTeamUsers()
    orgId = seed.orgId
    victimUserId = seed.victimUserId
    attackerUserId = seed.attackerUserId
    ;[q1, q2] = await loadQuestionIds()
    attacker = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
    await captureDiscardAction(browser)
  })

  const softDeleteMarkerSessions = async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('config->>e2e_marker', E2E_REDTEAM_DISCARD_DEVICE_MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`soft-delete marker sessions: ${error.message}`)
    if ((data?.length ?? 0) > 0) console.info(`[discard-device] soft-deleted ${data?.length}`)
  }

  // A failed beforeAll skips every afterEach; the session it seeded must not outlive the file.
  test.afterAll(async () => {
    const errors: string[] = []
    try {
      await softDeleteMarkerSessions()
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await ctx?.close()
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(ATTACKER_EMAIL)
    await cleanupStudentActiveSessions(VICTIM_EMAIL)
  })

  test.afterEach(softDeleteMarkerSessions)

  test('UG: a device that lost the quiz cannot discard it, also with a hostile device id', async () => {
    const id = await seedSession({ studentId: attackerUserId, device: DEVICE_A })
    expect((await claim(id, DEVICE_B)).error).toBeNull()
    const held = { active_device_id: DEVICE_B, ended_at: null, deleted_at: null }
    expect(await readSession(id)).toEqual(held)

    expect(errorOf(await invoke({ sessionId: id, deviceId: DEVICE_A }))).toContain(TAKEN_OVER)
    expect(await readSession(id)).toEqual(held)

    for (const deviceId of [
      null,
      '',
      `${DEVICE_A},deleted_at.is.null`,
      `${DEVICE_A}"),active_device_id.not.is.null,("`,
      [DEVICE_B],
    ]) {
      const res = await invoke({ sessionId: id, deviceId })
      expect(errorOf(res), JSON.stringify(deviceId)).toBe('Invalid input')
      expect(await readSession(id)).toEqual(held)
    }

    // CONTROL: the device that holds the quiz discards it.
    expect(await invoke({ sessionId: id, deviceId: DEVICE_B })).toContain('"success":true')
    expect((await readSession(id)).deleted_at).not.toBeNull()
  })

  test("UH: a victim's quiz answers like an id that does not exist", async () => {
    const victim = await seedSession({ studentId: victimUserId, device: DEVICE_B })
    const open = { active_device_id: DEVICE_B, ended_at: null, deleted_at: null }
    expect(await readSession(victim)).toEqual(open)

    for (const deviceId of [DEVICE_A, DEVICE_B]) {
      expect(errorOf(await invoke({ sessionId: victim, deviceId }))).toBe(NOT_FOUND)
      expect(await readSession(victim)).toEqual(open)
      expect(errorOf(await invoke({ sessionId: randomUUID(), deviceId }))).toBe(NOT_FOUND)
    }

    // CONTROL: the attacker's own quiz on another device does give the takeover answer.
    const own = await seedSession({ studentId: attackerUserId, device: DEVICE_B })
    expect(errorOf(await invoke({ sessionId: own, deviceId: DEVICE_A }))).toContain(TAKEN_OVER)
  })

  test('UI: a discard in parallel with a takeover never deletes the quiz of the new device', async () => {
    const outcomes: string[] = []
    for (let round = 0; round < RACE_ROUNDS; round++) {
      const id = await seedSession({ studentId: attackerUserId, device: DEVICE_A })
      const [res, claimed] = await Promise.all([
        invoke({ sessionId: id, deviceId: DEVICE_A }),
        claimAfterReads(id, round),
      ])
      const row = await readSession(id)
      outcomes.push(
        [
          res.includes('"success":true') ? 'discarded' : errorOf(res)?.slice(0, TAKEN_OVER.length),
          claimed.error?.message ?? 'claimed',
          row.deleted_at === null ? 'open' : 'deleted',
          row.active_device_id === DEVICE_B ? 'B' : 'A',
        ].join(' | '),
      )
      await softDeleteMarkerSessions()
    }
    console.info(`[discard-device] race: ${JSON.stringify(outcomes)}`)
    expect(outcomes).toHaveLength(RACE_ROUNDS)
    const consistent = [
      'discarded | session_discarded | deleted | A',
      `${TAKEN_OVER} | claimed | open | B`,
    ]
    expect(outcomes.filter((o) => !consistent.includes(o))).toEqual([])

    // CONTROL: without a claim, the same call discards.
    const id = await seedSession({ studentId: attackerUserId, device: DEVICE_A })
    expect(await invoke({ sessionId: id, deviceId: DEVICE_A })).toContain('"success":true')
    expect((await readSession(id)).deleted_at).not.toBeNull()
  })
})
