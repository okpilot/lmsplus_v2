/**
 * Red Team Spec: GET /api/internal-exam/session-status route gates (Vectors QE, QF, QG, #1778)
 *
 * QE: the route sits outside the proxy.ts matcher. Anonymous, `__recovery_pending=1`, a consent
 * cookie bound to another user, no consent cookie, a missing / malformed / repeated sessionId and a
 * POST. Expected: 401 / 403 / 403 / 403 / 400 / 405, no session state in any body,
 * `Cache-Control: private, no-store` on every response.
 * CONTROL: the owner with its own cookies gets 200 `{extraSeconds, ended}`.
 *
 * QF: a peer student and the same-org admin (whose `instructors_read_sessions` RLS policy admits
 * the row) call the route with the victim's live session id. Expected: 404 `not_found`, the same
 * body as a random uuid. CONTROL: the owner gets 200 with the stored extra_seconds.
 *
 * QG: the owner's own practice-mode row, the owner's soft-deleted internal_exam row, and the
 * owner's live row after the owner is soft-deleted. Expected: 404 `not_found` each.
 * CONTROL: the internal_exam row returns 200 before each soft delete.
 *
 * Hermetic: marker-named students; afterEach soft-deletes every inserted session and restores the
 * QG student's users.deleted_at.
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
import { pickSubjectWithQuestions } from './helpers/seed-quiz'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>
type Creds = { email: string; password: string; id: string }

const MARKER = 'redteam-session-status'
const ROUTE = '/api/internal-exam/session-status'
const NO_STORE = 'private, no-store'
const EXTRA = 420
const mk = (n: string): Creds => ({
  email: `${MARKER}-${n}@lmsplus.local`,
  password: `${MARKER}-${n}-2026!`,
  id: '',
})
const VICTIM = mk('victim')
const PEER = mk('peer')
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

async function ok(res: APIResponse, extraSeconds: number): Promise<void> {
  const text = await res.text()
  expect(res.status(), text).toBe(200)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  expect(JSON.parse(text)).toEqual({ extraSeconds, ended: false })
}

async function denied(res: APIResponse, status: number, error: string): Promise<void> {
  const text = await res.text()
  expect(res.status(), text).toBe(status)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  expect(JSON.parse(text)).toEqual({ error })
}

test.describe('Red Team: session-status route gates (QE, QF, QG)', () => {
  test.setTimeout(150_000)

  let admin: Admin
  let orgId: string
  let subjectId: string
  const sessionIds: string[] = []

  async function insertSession(
    studentId: string,
    o: { mode?: 'internal_exam' | 'quick_quiz'; extra?: number; ended?: boolean } = {},
  ): Promise<string> {
    const mode = o.mode ?? 'internal_exam'
    const res = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode,
        subject_id: subjectId,
        config: { question_ids: [] },
        total_questions: 0,
        time_limit_seconds: mode === 'internal_exam' ? 3600 : null,
        extra_seconds: o.extra ?? 0,
        started_at: new Date().toISOString(),
        ended_at: o.ended ? new Date().toISOString() : null,
      })
      .select('id')
      .single()
    if (res.error || !res.data) throw new Error(`insert session: ${res.error?.message ?? 'no row'}`)
    sessionIds.push(res.data.id)
    return res.data.id
  }

  async function softDeleteSession(id: string): Promise<void> {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .select('id')
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    ADMIN.id = a.adminUserId
    for (const s of [VICTIM, PEER, LEAVER]) {
      s.id = await upsertUser(admin, s.email, s.password, orgId)
      const { error } = await admin.from('users').update({ deleted_at: null }).eq('id', s.id)
      if (error) throw new Error(`revive ${s.email}: ${error.message}`)
    }
    for (const u of [VICTIM, PEER, LEAVER, ADMIN]) await seedConsentIfAbsent(admin, u.id)
    subjectId = (await pickSubjectWithQuestions(admin, { orgId })).subjectId
    const now = new Date().toISOString()
    const { error } = await admin
      .from('quiz_sessions')
      .update({ ended_at: now })
      .in('student_id', [VICTIM.id, PEER.id, LEAVER.id])
      .is('ended_at', null)
      .select('id')
    if (error) throw new Error(`close stale sessions: ${error.message}`)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const ids = sessionIds.splice(0)
    try {
      const { error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', ids)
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
    if (errors.length > 0) throw new Error(`session-status afterEach: ${errors.join('; ')}`)
  })

  test('QE: anonymous, recovery-pending, foreign or missing consent, bad query and POST are refused', async ({
    browser,
    playwright,
  }) => {
    const ctx = await login(browser, VICTIM)
    const sessionId = await insertSession(VICTIM.id, { extra: EXTRA })
    const url = `${ROUTE}?sessionId=${sessionId}`

    const anon = await playwright.request.newContext({ baseURL: 'http://localhost:3000' })
    try {
      await denied(await anon.get(url), 401, 'unauthenticated')
    } finally {
      await anon.dispose()
    }

    try {
      await ok(await ctx.request.get(url), EXTRA)

      await setCookie(ctx, '__recovery_pending', '1')
      await denied(await ctx.request.get(url), 403, 'recovery_pending')
      await setCookie(ctx, '__recovery_pending', '0')
      await ok(await ctx.request.get(url), EXTRA)

      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(PEER.id))
      await denied(await ctx.request.get(url), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, `${CURRENT_TOS_VERSION}:${CURRENT_PRIVACY_VERSION}`)
      await denied(await ctx.request.get(url), 403, 'consent_required')
      const kept = (await ctx.cookies()).filter((c) => c.name !== CONSENT_COOKIE)
      await ctx.clearCookies()
      await ctx.addCookies(kept)
      await denied(await ctx.request.get(url), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(VICTIM.id))
      await ok(await ctx.request.get(url), EXTRA)

      for (const bad of [
        ROUTE,
        `${ROUTE}?sessionId=not-a-uuid`,
        `${ROUTE}?sessionId=${sessionId}&sessionId=${sessionId}`,
        `${ROUTE}?sessionId=${sessionId}'%20or%201=1--`,
      ]) {
        await denied(await ctx.request.get(bad), 400, 'invalid_request')
      }

      const post = await ctx.request.post(url, { data: { sessionId } })
      expect(post.status()).toBe(405)
      expect(await post.text()).not.toContain(String(EXTRA))
    } finally {
      await ctx.close()
    }
  })

  test("QF: a peer student and the same-org admin get 404 for the victim's session", async ({
    browser,
  }) => {
    const vCtx = await login(browser, VICTIM)
    const sessionId = await insertSession(VICTIM.id, { extra: EXTRA })
    const url = `${ROUTE}?sessionId=${sessionId}`
    try {
      await ok(await vCtx.request.get(url), EXTRA)
    } finally {
      await vCtx.close()
    }

    const egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    const rls = await egmontAdmin
      .from('quiz_sessions')
      .select('id, extra_seconds')
      .eq('id', sessionId)
      .is('deleted_at', null)
    expect(rls.error).toBeNull()
    expect(rls.data).toEqual([{ id: sessionId, extra_seconds: EXTRA }])

    for (const who of [PEER, ADMIN]) {
      const ctx = await login(browser, who)
      try {
        await denied(await ctx.request.get(url), 404, 'not_found')
        await denied(
          await ctx.request.get(`${ROUTE}?sessionId=${crypto.randomUUID()}`),
          404,
          'not_found',
        )
      } finally {
        await ctx.close()
      }
    }
  })

  test('QG: own practice row, own soft-deleted row and a soft-deleted owner get 404', async ({
    browser,
  }) => {
    const ctx = await login(browser, LEAVER)
    try {
      const practice = await insertSession(LEAVER.id, { mode: 'quick_quiz', ended: true })
      await denied(await ctx.request.get(`${ROUTE}?sessionId=${practice}`), 404, 'not_found')

      const gone = await insertSession(LEAVER.id, { extra: 60, ended: false })
      await ok(await ctx.request.get(`${ROUTE}?sessionId=${gone}`), 60)
      await softDeleteSession(gone)
      await denied(await ctx.request.get(`${ROUTE}?sessionId=${gone}`), 404, 'not_found')

      const live = await insertSession(LEAVER.id, { extra: EXTRA })
      await ok(await ctx.request.get(`${ROUTE}?sessionId=${live}`), EXTRA)
      const { data, error } = await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', LEAVER.id)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)
      await denied(await ctx.request.get(`${ROUTE}?sessionId=${live}`), 404, 'not_found')
    } finally {
      await ctx.close()
    }
  })
})
