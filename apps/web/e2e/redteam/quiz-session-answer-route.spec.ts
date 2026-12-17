/**
 * Red Team Spec: GET /api/quiz/session-answer route gates (Vectors SB, SC, SD, SE, #2198)
 *
 * SB: the route sits outside the proxy.ts matcher. Anonymous, `__recovery_pending=1`, a consent
 * cookie bound to another user, no consent cookie, a missing / malformed / repeated sessionId or
 * questionId and a POST. Expected: 401 / 403 / 403 / 403 / 400 / 405, no answer in any body,
 * `private, no-store` on every response. CONTROL: the owner gets 200 with the stored answer.
 * SC: a peer student and the same-org admin call the route with the owner's session id.
 * Expected: 404 `not_found`, the body of a random uuid. CONTROL: the owner gets 200.
 * SD: the student's ended, saved and discarded sessions while an internal exam is live.
 * Expected: `answer: null`. CONTROL: the same reads return the answer with no live exam and with
 * a live mock exam; the live internal exam's own answer is returned.
 * SE: a Discovery session and a student soft-deleted after login. Expected: 404 `not_found`.
 * CONTROL: a quick_quiz session and the same session before the soft delete return 200.
 *
 * Hermetic: marker-named students; afterEach soft-deletes every marker session and restores the
 * SE student's users.deleted_at.
 */

import { type APIResponse, type Browser, type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import {
  CONSENT_COOKIE,
  CURRENT_PRIVACY_VERSION,
  CURRENT_TOS_VERSION,
} from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedConsentRecords } from './helpers/seed-consent'
import { upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_SESSION_ANSWER_MARKER as MARKER } from './helpers/seed-markers'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>
type Creds = { email: string; password: string; id: string }
type Mode = 'quick_quiz' | 'mock_exam' | 'internal_exam' | 'discovery'

const ROUTE = '/api/quiz/session-answer'
const NO_STORE = 'private, no-store'
const mk = (n: string): Creds => ({
  email: `${MARKER}-${n}@lmsplus.local`,
  password: `${MARKER}-${n}-2026!`,
  id: '',
})
const OWNER = mk('owner')
const PEER = mk('peer')
const LIVE = mk('live')
const LEAVER = mk('leaver')
const ADMIN: Creds = { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, id: '' }

async function seedConsentIfAbsent(admin: Admin, userId: string): Promise<void> {
  const { data, error } = await admin
    .from('user_consents')
    .select('document_type')
    .eq('user_id', userId)
    .in('document_version', [CURRENT_TOS_VERSION, CURRENT_PRIVACY_VERSION])
  if (error) throw new Error(`user_consents: ${error.message}`)
  if ((data ?? []).length >= 2) return
  await seedConsentRecords(userId)
}

async function login(browser: Browser, c: Creds): Promise<BrowserContext> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/')
  await page.fill('input[type="email"]', c.email)
  await page.fill('input[type="password"]', c.password)
  await Promise.all([
    page.waitForURL(/\/app\/(admin\/)?dashboard(?:\?.*)?$/, { timeout: 30_000 }),
    page.click('button[type="submit"]'),
  ])
  await page.close()
  return context
}

async function setCookie(context: BrowserContext, name: string, value: string): Promise<void> {
  await context.addCookies([
    { name, value, domain: 'localhost', path: '/', httpOnly: true, secure: false, sameSite: 'Lax' },
  ])
}

async function body(res: APIResponse, status: number): Promise<unknown> {
  const text = await res.text()
  expect(res.status(), text).toBe(status)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  return JSON.parse(text)
}

async function denied(res: APIResponse, status: number, error: string): Promise<void> {
  expect(await body(res, status)).toEqual({ error })
}

test.describe('Red Team: session-answer route gates (SB, SC, SD, SE)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let orgId: string
  let q1: string
  let q2: string

  const url = (sessionId: string, questionId: string) =>
    `${ROUTE}?sessionId=${sessionId}&questionId=${questionId}`

  async function insertSession(
    studentId: string,
    mode: Mode,
    o: { ended?: boolean; saved?: boolean; discarded?: boolean } = {},
  ): Promise<string> {
    const now = new Date().toISOString()
    const timed = mode === 'mock_exam' || mode === 'internal_exam'
    const res = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode,
        config: { question_ids: [q1, q2], e2e_marker: MARKER },
        total_questions: 2,
        time_limit_seconds: timed ? 3600 : null,
        started_at: now,
        ended_at: o.ended ? now : null,
        saved_at: o.saved ? now : null,
        deleted_at: o.saved || o.discarded ? now : null,
      })
      .select('id')
      .single()
    if (res.error || !res.data) throw new Error(`insert ${mode}: ${res.error?.message ?? 'no row'}`)
    return res.data.id as string
  }

  async function insertAnswer(
    sessionId: string,
    studentId: string,
    questionId: string,
    answer: Record<string, unknown>,
  ): Promise<void> {
    const { error } = await admin.from('quiz_session_progress').insert({
      session_id: sessionId,
      question_id: questionId,
      student_id: studentId,
      answer,
      answered_at: new Date().toISOString(),
    })
    if (error) throw new Error(`insert progress: ${error.message}`)
  }

  async function softDelete(id: string): Promise<void> {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .is('deleted_at', null)
      .select('id')
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    ADMIN.id = a.adminUserId
    for (const s of [OWNER, PEER, LIVE, LEAVER]) {
      s.id = await upsertUser(admin, s.email, s.password, orgId)
      const { error } = await admin.from('users').update({ deleted_at: null }).eq('id', s.id)
      if (error) throw new Error(`revive ${s.email}: ${error.message}`)
    }
    for (const u of [OWNER, PEER, LIVE, LEAVER, ADMIN]) await seedConsentIfAbsent(admin, u.id)
    const { data, error } = await admin
      .from('questions')
      .select('id')
      .eq('organization_id', orgId)
      .eq('status', 'active')
      .is('deleted_at', null)
      .order('id')
      .limit(2)
    if (error) throw new Error(`questions: ${error.message}`)
    if (!data || data.length < 2) throw new Error('need 2 active questions')
    q1 = data[0]?.id as string
    q2 = data[1]?.id as string
    const { error: closeErr } = await admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .in('student_id', [OWNER.id, PEER.id, LIVE.id, LEAVER.id])
      .is('ended_at', null)
      .is('deleted_at', null)
      .select('id')
    if (closeErr) throw new Error(`close stale sessions: ${closeErr.message}`)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      const { error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('config->>e2e_marker', MARKER)
        .is('deleted_at', null)
        .select('id')
      if (error) throw new Error(`sessions: ${error.message}`)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      const { data, error } = await admin
        .from('users')
        .update({ deleted_at: null })
        .eq('id', LEAVER.id)
        .select('id')
      if (error) throw new Error(`revive leaver: ${error.message}`)
      if (data?.length !== 1) throw new Error(`revive leaver: ${data?.length ?? 0} rows`)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`session-answer afterEach: ${errors.join('; ')}`)
  })

  test('SB: anonymous, recovery-pending, foreign or missing consent, bad query and POST are refused', async ({
    browser,
    playwright,
  }) => {
    const ctx = await login(browser, OWNER)
    const sessionId = await insertSession(OWNER.id, 'quick_quiz')
    await insertAnswer(sessionId, OWNER.id, q1, { selected_option_id: 'c' })
    const good = url(sessionId, q1)
    const owned = { status: 'open', answer: { selected_option_id: 'c' } }

    const anon = await playwright.request.newContext({ baseURL: 'http://localhost:3000' })
    try {
      await denied(await anon.get(good), 401, 'unauthenticated')
    } finally {
      await anon.dispose()
    }

    try {
      expect(await body(await ctx.request.get(good), 200)).toEqual(owned)

      await setCookie(ctx, '__recovery_pending', '1')
      await denied(await ctx.request.get(good), 403, 'recovery_pending')
      await setCookie(ctx, '__recovery_pending', '0')
      expect(await body(await ctx.request.get(good), 200)).toEqual(owned)

      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(PEER.id))
      await denied(await ctx.request.get(good), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, `${CURRENT_TOS_VERSION}:${CURRENT_PRIVACY_VERSION}`)
      await denied(await ctx.request.get(good), 403, 'consent_required')
      const kept = (await ctx.cookies()).filter((c) => c.name !== CONSENT_COOKIE)
      await ctx.clearCookies()
      await ctx.addCookies(kept)
      await denied(await ctx.request.get(good), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(OWNER.id))
      expect(await body(await ctx.request.get(good), 200)).toEqual(owned)

      for (const bad of [
        ROUTE,
        `${ROUTE}?sessionId=${sessionId}`,
        `${ROUTE}?questionId=${q1}`,
        url('not-a-uuid', q1),
        url(sessionId, 'not-a-uuid'),
        `${good}&sessionId=${sessionId}`,
        `${good}&questionId=${q2}`,
        `${good}'%20or%201=1--`,
      ]) {
        await denied(await ctx.request.get(bad), 400, 'invalid_request')
      }

      const post = await ctx.request.post(good, { data: { sessionId, questionId: q1 } })
      expect(post.status()).toBe(405)
      expect(await post.text()).not.toContain('selected_option_id')
    } finally {
      await ctx.close()
    }
  })

  test("SC: a peer student and the same-org admin get 404 for the owner's session", async ({
    browser,
  }) => {
    const sessionId = await insertSession(OWNER.id, 'quick_quiz')
    await insertAnswer(sessionId, OWNER.id, q1, { selected_option_id: 'd' })
    const target = url(sessionId, q1)

    const oCtx = await login(browser, OWNER)
    try {
      expect(await body(await oCtx.request.get(target), 200)).toEqual({
        status: 'open',
        answer: { selected_option_id: 'd' },
      })
    } finally {
      await oCtx.close()
    }

    const adminClient = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    const rls = await adminClient
      .from('quiz_sessions')
      .select('id')
      .eq('id', sessionId)
      .is('deleted_at', null)
    expect(rls.error).toBeNull()
    expect(rls.data).toEqual([{ id: sessionId }])

    for (const who of [PEER, ADMIN]) {
      const ctx = await login(browser, who)
      try {
        await denied(await ctx.request.get(target), 404, 'not_found')
        await denied(await ctx.request.get(url(crypto.randomUUID(), q1)), 404, 'not_found')
      } finally {
        await ctx.close()
      }
    }
  })

  test('SD: ended, saved and discarded answers are blank while an internal exam is live', async ({
    browser,
  }) => {
    const ctx = await login(browser, LIVE)
    const ended = await insertSession(LIVE.id, 'quick_quiz', { ended: true })
    const saved = await insertSession(LIVE.id, 'quick_quiz', { saved: true })
    const discarded = await insertSession(LIVE.id, 'quick_quiz', { discarded: true })
    const rows = [
      { id: ended, status: 'ended', answer: { selected_option_id: 'a' } },
      { id: saved, status: 'saved', answer: { selected_option_id: 'b' } },
      { id: discarded, status: 'discarded', answer: { selected_option_id: 'c' } },
    ]
    for (const r of rows) await insertAnswer(r.id, LIVE.id, q1, r.answer)

    try {
      const readAll = async (blank: boolean) => {
        for (const r of rows) {
          expect(await body(await ctx.request.get(url(r.id, q1)), 200)).toEqual({
            status: r.status,
            answer: blank ? null : r.answer,
          })
        }
      }

      await readAll(false)
      const mock = await insertSession(LIVE.id, 'mock_exam')
      await readAll(false)
      await softDelete(mock)

      const exam = await insertSession(LIVE.id, 'internal_exam')
      await insertAnswer(exam, LIVE.id, q2, { selected_option_id: 'b' })
      await readAll(true)
      expect(await body(await ctx.request.get(url(exam, q2)), 200)).toEqual({
        status: 'open',
        answer: { selected_option_id: 'b' },
      })
    } finally {
      await ctx.close()
    }
  })

  test('SE: a Discovery session and a student deactivated after login get 404', async ({
    browser,
  }) => {
    const ctx = await login(browser, LEAVER)
    try {
      const quiz = await insertSession(LEAVER.id, 'quick_quiz', { ended: true })
      await insertAnswer(quiz, LEAVER.id, q1, { selected_option_id: 'a' })
      expect(await body(await ctx.request.get(url(quiz, q1)), 200)).toEqual({
        status: 'ended',
        answer: { selected_option_id: 'a' },
      })

      const discovery = await insertSession(LEAVER.id, 'discovery')
      await insertAnswer(discovery, LEAVER.id, q1, { selected_option_id: 'b' })
      const raw = await admin
        .from('quiz_session_progress')
        .select('answer')
        .eq('session_id', discovery)
      expect(raw.error).toBeNull()
      expect(raw.data).toEqual([{ answer: { selected_option_id: 'b' } }])
      await denied(await ctx.request.get(url(discovery, q1)), 404, 'not_found')
      await softDelete(discovery)

      const live = await insertSession(LEAVER.id, 'quick_quiz')
      await insertAnswer(live, LEAVER.id, q1, { selected_option_id: 'd' })
      expect(await body(await ctx.request.get(url(live, q1)), 200)).toEqual({
        status: 'open',
        answer: { selected_option_id: 'd' },
      })
      const { data, error } = await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', LEAVER.id)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)
      await denied(await ctx.request.get(url(live, q1)), 404, 'not_found')
    } finally {
      await ctx.close()
    }
  })
})
