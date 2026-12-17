/**
 * Red Team Spec: GET /api/quiz/comments route gates (Vectors RS, RT, RU, RV, #1527)
 *
 * RS: the route sits outside the proxy.ts matcher. Anonymous, `__recovery_pending=1`, a foreign,
 * unbound or missing consent cookie, a bad query and a POST. Expected: 401 / 403 / 403 / 400 / 405.
 * CONTROL: the same student with its own cookies gets 200 and the comment.
 *
 * RT: a student of another org and a student enrolled in VFR_RT only request a PPL question's
 * comments. Expected: the same 200 `{comments: []}` as for a random uuid.
 *
 * RU: a student with a live internal exam requests the comments, its own one included.
 * Expected: `{comments: []}`. CONTROL: a live mock exam leaves them readable.
 *
 * RV: a soft-deleted comment, and a soft-deleted student with a live cookie. Expected: omitted;
 * `{comments: []}`. CONTROL: both are readable before the soft delete.
 *
 * Hermetic: comment bodies carry MARKER and are hard-deleted (docs/database.md §3); sessions carry
 * E2E_REDTEAM_LIVE_EXAM_MARKER; afterEach restores LEAVER's users.deleted_at.
 */

import { type APIResponse, type Browser, type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import {
  CONSENT_COOKIE,
  CURRENT_PRIVACY_VERSION,
  CURRENT_TOS_VERSION,
} from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'
import { seedConsentRecords } from './helpers/seed-consent'
import { getOrCreateOtherOrg, upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_COMMENT_ROUTE_MARKER as MARKER } from './helpers/seed-markers'

type Admin = ReturnType<typeof getAdminClient>
type Creds = { email: string; password: string; id: string }
type CommentBody = { comments: Record<string, unknown>[] }

const ROUTE = '/api/quiz/comments'
const NO_STORE = 'private, no-store'
const PPL_COURSE_ID = 'c0a5e000-0000-4000-8000-000000000001'
const VFR_RT_COURSE_ID = 'c0a5e000-0000-4000-8000-000000000002'
const COMMENT_KEYS = ['body', 'created_at', 'id', 'question_id', 'user_id', 'users']
const mk = (n: string): Creds => ({
  email: `redteam-comment-route-${n}@lmsplus.local`,
  password: `redteam-comment-route-${n}-2026!`,
  id: '',
})
const AUTHOR = mk('author')
const READER = mk('reader')
const RT_ONLY = mk('rt-only')
const FOREIGN = mk('foreign')
const LEAVER = mk('leaver')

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
    page.waitForURL(/\/app\/dashboard(?:\?.*)?$/, { timeout: 30_000 }),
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

/** Sorted ids of a 200 answer; every row holds exactly the public comment keys. */
async function okIds(res: APIResponse): Promise<unknown[]> {
  const text = await res.text()
  expect(res.status(), text).toBe(200)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  const body = JSON.parse(text) as CommentBody
  expect(Object.keys(body)).toEqual(['comments'])
  for (const c of body.comments) expect(Object.keys(c).sort()).toEqual(COMMENT_KEYS)
  return body.comments.map((c) => c.id).sort()
}

async function denied(res: APIResponse, status: number, error: string): Promise<void> {
  const text = await res.text()
  expect(res.status(), text).toBe(status)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  expect(JSON.parse(text)).toEqual({ error })
}

test.describe('Red Team: quiz comments route gates (RS, RT, RU, RV)', () => {
  test.setTimeout(150_000)

  let admin: Admin
  let live: LiveExamContext
  let questionId: string
  let url: string

  async function comment(userId: string): Promise<string> {
    const { data, error } = await admin
      .from('question_comments')
      .insert({ question_id: questionId, user_id: userId, body: `${MARKER} ${userId}` })
      .select('id')
      .single()
    if (error || !data) throw new Error(`seed comment: ${error?.message ?? 'no row'}`)
    return data.id
  }

  async function removeComments(): Promise<void> {
    const { data, error } = await admin
      .from('question_comments')
      .delete()
      .like('body', `${MARKER}%`)
      .select('id')
    if (error) throw new Error(`comments: ${error.message}`)
    if (data.length > 0) console.log(`[comment-route] removed ${data.length} comment(s)`)
  }

  async function reviveLeaver(): Promise<void> {
    const { data, error } = await admin
      .from('users')
      .update({ deleted_at: null })
      .eq('id', LEAVER.id)
      .select('id')
    if (error) throw new Error(`revive leaver: ${error.message}`)
    if (data.length !== 1) throw new Error(`revive leaver: ${data.length} rows`)
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const base = await setupLiveExamContext()
    for (const c of [AUTHOR, READER, RT_ONLY, LEAVER]) {
      c.id = await upsertUser(admin, c.email, c.password, base.orgId)
    }
    FOREIGN.id = await upsertUser(
      admin,
      FOREIGN.email,
      FOREIGN.password,
      await getOrCreateOtherOrg(admin),
    )
    await reviveLeaver()
    for (const c of [READER, RT_ONLY, FOREIGN, LEAVER]) await seedConsentIfAbsent(admin, c.id)
    live = { ...base, studentId: READER.id }
    questionId = base.questions[0].id
    url = `${ROUTE}?questionId=${questionId}`

    const subject = await admin
      .from('easa_subjects')
      .select('course_id')
      .eq('id', base.questions[0].subjectId)
      .single()
    if (subject.error) throw new Error(`subject: ${subject.error.message}`)
    expect(subject.data.course_id).toBe(PPL_COURSE_ID)

    const unenrol = await admin
      .from('course_enrolments')
      .update({ deleted_at: new Date().toISOString() })
      .eq('user_id', RT_ONLY.id)
      .eq('course_id', PPL_COURSE_ID)
      .is('deleted_at', null)
    if (unenrol.error) throw new Error(`unenrol PPL: ${unenrol.error.message}`)
    const enrolled = async (id: string) => {
      const { data, error } = await admin
        .from('course_enrolments')
        .select('course_id')
        .eq('user_id', id)
        .is('deleted_at', null)
      if (error) throw new Error(`enrolments: ${error.message}`)
      return data.map((r) => r.course_id)
    }
    expect(await enrolled(RT_ONLY.id)).toEqual([VFR_RT_COURSE_ID])
    expect(await enrolled(FOREIGN.id)).toContain(PPL_COURSE_ID)
  })

  test.beforeEach(async () => {
    await removeComments()
    await clearOpenSessions(admin, READER.id, 'comment-route')
  })

  test.afterEach(async () => {
    const errors: string[] = []
    for (const step of [
      removeComments,
      reviveLeaver,
      () => cleanupLiveExamFixtures(admin, READER.id),
    ]) {
      try {
        await step()
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (errors.length > 0) throw new Error(`comment-route afterEach: ${errors.join('; ')}`)
  })

  test('RS: anonymous, recovery-pending, foreign or missing consent, bad query and POST are refused', async ({
    browser,
    playwright,
  }) => {
    const id = await comment(AUTHOR.id)

    const anon = await playwright.request.newContext({ baseURL: 'http://localhost:3000' })
    try {
      await denied(await anon.get(url), 401, 'unauthenticated')
      await denied(await anon.get(ROUTE), 401, 'unauthenticated')
    } finally {
      await anon.dispose()
    }

    const ctx = await login(browser, READER)
    try {
      expect(await okIds(await ctx.request.get(url))).toEqual([id])

      await setCookie(ctx, '__recovery_pending', '1')
      await denied(await ctx.request.get(url), 403, 'recovery_pending')
      await setCookie(ctx, '__recovery_pending', '0')
      expect(await okIds(await ctx.request.get(url))).toEqual([id])

      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(AUTHOR.id))
      await denied(await ctx.request.get(url), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, `${CURRENT_TOS_VERSION}:${CURRENT_PRIVACY_VERSION}`)
      await denied(await ctx.request.get(url), 403, 'consent_required')
      const kept = (await ctx.cookies()).filter((c) => c.name !== CONSENT_COOKIE)
      await ctx.clearCookies()
      await ctx.addCookies(kept)
      await denied(await ctx.request.get(url), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(READER.id))
      expect(await okIds(await ctx.request.get(url))).toEqual([id])

      for (const bad of [
        ROUTE,
        `${ROUTE}?questionId=`,
        `${ROUTE}?questionId=not-a-uuid`,
        `${url}&questionId=${questionId}`,
        `${url}&userId=${AUTHOR.id}`,
        `${url}&constructor=1`,
        `${url},deleted_at.not.is.null`,
        `${url}'%20or%201=1--`,
      ]) {
        await denied(await ctx.request.get(bad), 400, 'invalid_input')
      }

      const post = await ctx.request.post(url, {
        data: { questionId, body: `${MARKER} post` },
      })
      expect(post.status()).toBe(405)
      expect(await post.text()).not.toContain(MARKER)
      const { data, error } = await admin
        .from('question_comments')
        .select('id')
        .like('body', `${MARKER}%`)
      expect(error).toBeNull()
      expect(data).toEqual([{ id }])
    } finally {
      await ctx.close()
    }
  })

  test("RT: another org's student and a student not enrolled in PPL get the same empty answer as for an unknown question", async ({
    browser,
  }) => {
    const id = await comment(AUTHOR.id)
    const reader = await login(browser, READER)
    try {
      expect(await okIds(await reader.request.get(url))).toEqual([id])
    } finally {
      await reader.close()
    }

    for (const who of [FOREIGN, RT_ONLY]) {
      const ctx = await login(browser, who)
      try {
        const hidden = await ctx.request.get(url)
        expect(await okIds(hidden), who.email).toEqual([])
        const unknown = await ctx.request.get(`${ROUTE}?questionId=${crypto.randomUUID()}`)
        expect(await okIds(unknown), who.email).toEqual([])
        expect(await hidden.text()).toBe(await unknown.text())
      } finally {
        await ctx.close()
      }
    }
  })

  test('RU: a live internal exam hides every comment from its student, the own one included', async ({
    browser,
  }) => {
    const ids = [await comment(AUTHOR.id), await comment(READER.id)].sort()
    const ctx = await login(browser, READER)
    try {
      expect(await okIds(await ctx.request.get(url))).toEqual(ids)

      await insertOpenSession(live, 'mock_exam')
      expect(await okIds(await ctx.request.get(url))).toEqual(ids)
      await clearOpenSessions(admin, READER.id, 'comment-route')

      await insertOpenSession(live, 'internal_exam')
      expect(await okIds(await ctx.request.get(url))).toEqual([])
    } finally {
      await ctx.close()
    }
  })

  test('RV: a soft-deleted comment is omitted and a soft-deleted student reads nothing', async ({
    browser,
  }) => {
    const kept = await comment(AUTHOR.id)
    const gone = await comment(AUTHOR.id)
    const ctx = await login(browser, LEAVER)
    try {
      expect(await okIds(await ctx.request.get(url))).toEqual([kept, gone].sort())

      const now = new Date().toISOString()
      const del = await admin
        .from('question_comments')
        .update({ deleted_at: now })
        .eq('id', gone)
        .select('id')
      expect(del.error).toBeNull()
      expect(del.data).toHaveLength(1)
      expect(await okIds(await ctx.request.get(url))).toEqual([kept])

      const leave = await admin
        .from('users')
        .update({ deleted_at: now })
        .eq('id', LEAVER.id)
        .select('id')
      expect(leave.error).toBeNull()
      expect(leave.data).toHaveLength(1)
      expect(await okIds(await ctx.request.get(url))).toEqual([])
    } finally {
      await ctx.close()
    }
  })
})
