/**
 * Red Team Spec: GET /api/quiz/topics route gates (Vectors RW, RX, RY, RZ, SA, #1981)
 *
 * RW: the route sits outside the proxy.ts matcher. Anonymous, `__recovery_pending=1`, a consent
 * cookie bound to another user, no consent cookie, a missing / malformed / repeated / extra query
 * param and a POST. Expected: 401 / 403 / 403 / 403 / 400 / 405, `private, no-store` on each denial.
 * RX: a student whose enrolment is removed after login. Expected: the body of a random uuid.
 * RY: a student soft-deleted after login, JWT and consent cookie still valid. Expected: no topics.
 * RZ: a student in a live internal exam. Expected: no topics.
 * SA: a student of another organisation. Expected: counts of its own organisation only.
 * CONTROL (every vector): the enrolled, active, exam-free student gets 200 with the topics.
 *
 * Hermetic: marker-named students; afterEach soft-deletes the inserted session, restores
 * users.deleted_at and re-enrols. Syllabus and questions are read only.
 */

import { type APIResponse, type Browser, type BrowserContext, expect, test } from '@playwright/test'
import { enrolStudent } from '@repo/db/enrol-students'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import {
  CONSENT_COOKIE,
  CURRENT_PRIVACY_VERSION,
  CURRENT_TOS_VERSION,
} from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { seedConsentRecords } from './helpers/seed-consent'
import { getEgmontOrgId, getOrCreateOtherOrg, upsertUser } from './helpers/seed-core'
import { pickSubjectWithQuestions } from './helpers/seed-quiz'

type Admin = ReturnType<typeof getAdminClient>
type Creds = { email: string; password: string; id: string }

const MARKER = 'redteam-quiz-topics'
const ROUTE = '/api/quiz/topics'
const NO_STORE = 'private, no-store'
const mk = (n: string): Creds => ({
  email: `${MARKER}-${n}@lmsplus.local`,
  password: `${MARKER}-${n}-2026!`,
  id: '',
})
const STUDENT = mk('student')
const OUTSIDER = mk('outsider')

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
    page.waitForURL(/\/app\/dashboard(?:\?.*)?$/, { timeout: 60_000 }),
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

/** Asserts a 200 and returns the active-question count per topic id. */
async function topicCounts(res: APIResponse): Promise<Map<string, number>> {
  const text = await res.text()
  expect(res.status(), text).toBe(200)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  const { topics } = JSON.parse(text) as { topics?: unknown }
  if (!Array.isArray(topics)) throw new Error(`topics is not an array: ${text}`)
  return new Map(topics.map((t: { id: string; questionCount: number }) => [t.id, t.questionCount]))
}

async function denied(res: APIResponse, status: number, error: string): Promise<void> {
  const text = await res.text()
  expect(res.status(), text).toBe(status)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  expect(JSON.parse(text)).toEqual({ error })
}

/** The response for `url` is byte-identical to the one for an unknown subject: an empty list. */
async function sameAsUnknownSubject(ctx: BrowserContext, url: string): Promise<void> {
  const probe = await ctx.request.get(url)
  const unknown = await ctx.request.get(`${ROUTE}?subjectId=${crypto.randomUUID()}`)
  expect(probe.status()).toBe(200)
  expect(unknown.status()).toBe(200)
  const body = await probe.text()
  expect(JSON.parse(body)).toEqual({ topics: [] })
  expect(body).toBe(await unknown.text())
}

test.describe('Red Team: quiz topics route gates (RW, RX, RY, RZ, SA)', () => {
  test.setTimeout(150_000)

  let admin: Admin
  let orgId: string
  let otherOrgId: string
  let subjectId: string
  let topicId: string
  let url: string
  const sessionIds: string[] = []

  async function activeQuestions(org: string): Promise<number> {
    const { count, error } = await admin
      .from('questions')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', org)
      .eq('topic_id', topicId)
      .eq('status', 'active')
      .is('deleted_at', null)
    if (error || count === null) throw new Error(`count questions: ${error?.message ?? 'null'}`)
    return count
  }

  async function expectTopicsVisible(ctx: BrowserContext): Promise<void> {
    const counts = await topicCounts(await ctx.request.get(url))
    expect(counts.get(topicId)).toBe(await activeQuestions(orgId))
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    orgId = await getEgmontOrgId(admin)
    otherOrgId = await getOrCreateOtherOrg(admin)
    for (const [who, org] of [
      [STUDENT, orgId],
      [OUTSIDER, otherOrgId],
    ] as const) {
      who.id = await upsertUser(admin, who.email, who.password, org)
      await seedConsentIfAbsent(admin, who.id)
    }
    // State an interrupted earlier run leaves behind.
    const ids = [STUDENT.id, OUTSIDER.id]
    const revived = await admin
      .from('users')
      .update({ deleted_at: null })
      .in('id', ids)
      .select('id')
    if (revived.error) throw new Error(`revive: ${revived.error.message}`)
    const closed = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .in('student_id', ids)
      .is('ended_at', null)
      .is('deleted_at', null)
      .select('id')
    if (closed.error) throw new Error(`close stale sessions: ${closed.error.message}`)
    const picked = await pickSubjectWithQuestions(admin, { orgId })
    subjectId = picked.subjectId
    topicId = picked.topicId
    url = `${ROUTE}?subjectId=${subjectId}`
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const step = async (name: string, run: () => Promise<void>) => {
      try {
        await run()
      } catch (e) {
        errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    const ids = sessionIds.splice(0)
    await step('sessions', async () => {
      const { error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', ids)
        .is('deleted_at', null)
        .select('id')
      if (error) throw new Error(error.message)
    })
    await step('revive student', async () => {
      const { data, error } = await admin
        .from('users')
        .update({ deleted_at: null })
        .eq('id', STUDENT.id)
        .select('id')
      if (error) throw new Error(error.message)
      if (data?.length !== 1) throw new Error(`${data?.length ?? 0} rows`)
    })
    await step('re-enrol student', () => enrolStudent(admin, { userId: STUDENT.id, orgId }))
    if (errors.length > 0) throw new Error(`quiz-topics afterEach: ${errors.join('; ')}`)
  })

  test('RW: anonymous, recovery-pending, foreign or missing consent, bad query and POST are refused', async ({
    browser,
    playwright,
  }) => {
    const ctx = await login(browser, STUDENT)
    const anon = await playwright.request.newContext({ baseURL: 'http://localhost:3000' })
    try {
      await denied(await anon.get(url), 401, 'unauthenticated')
      await expectTopicsVisible(ctx)

      await setCookie(ctx, '__recovery_pending', '1')
      await denied(await ctx.request.get(url), 403, 'recovery_pending')
      await setCookie(ctx, '__recovery_pending', '0')
      await expectTopicsVisible(ctx)

      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(OUTSIDER.id))
      await denied(await ctx.request.get(url), 403, 'consent_required')
      const kept = (await ctx.cookies()).filter((c) => c.name !== CONSENT_COOKIE)
      await ctx.clearCookies()
      await ctx.addCookies(kept)
      await denied(await ctx.request.get(url), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(STUDENT.id))
      await expectTopicsVisible(ctx)

      for (const bad of [
        ROUTE,
        `${ROUTE}?subjectId=not-a-uuid`,
        `${url}&subjectId=${subjectId}`,
        `${url}&studentId=${OUTSIDER.id}`,
        `${url}'%20or%201=1--`,
      ]) {
        await denied(await ctx.request.get(bad), 400, 'invalid_input')
      }

      const post = await ctx.request.post(url, { data: { subjectId } })
      expect(post.status()).toBe(405)
      expect(await post.text()).not.toContain(topicId)
    } finally {
      await anon.dispose()
      await ctx.close()
    }
  })

  test('RX: a student un-enrolled after login sees the same answer as for an unknown subject', async ({
    browser,
  }) => {
    const ctx = await login(browser, STUDENT)
    try {
      await expectTopicsVisible(ctx)
      const { data, error } = await admin
        .from('course_enrolments')
        .update({ deleted_at: new Date().toISOString() })
        .eq('user_id', STUDENT.id)
        .is('deleted_at', null)
        .select('id')
      expect(error).toBeNull()
      expect((data ?? []).length).toBeGreaterThan(0)
      await sameAsUnknownSubject(ctx, url)
    } finally {
      await ctx.close()
    }
  })

  test('RY: a student deactivated after login gets no topics on a still-valid session', async ({
    browser,
  }) => {
    const ctx = await login(browser, STUDENT)
    try {
      await expectTopicsVisible(ctx)
      const { data, error } = await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', STUDENT.id)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)
      await sameAsUnknownSubject(ctx, url)
    } finally {
      await ctx.close()
    }
  })

  test('RZ: a student in a live internal exam gets no topics until the exam ends', async ({
    browser,
  }) => {
    const ctx = await login(browser, STUDENT)
    try {
      await expectTopicsVisible(ctx)
      const inserted = await admin
        .from('quiz_sessions')
        .insert({
          organization_id: orgId,
          student_id: STUDENT.id,
          mode: 'internal_exam',
          subject_id: subjectId,
          config: { question_ids: [] },
          total_questions: 0,
          time_limit_seconds: 3600,
          started_at: new Date().toISOString(),
        })
        .select('id')
        .single()
      if (inserted.error) throw new Error(`insert session: ${inserted.error.message}`)
      sessionIds.push(inserted.data.id)
      await sameAsUnknownSubject(ctx, url)

      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ ended_at: new Date().toISOString() })
        .eq('id', inserted.data.id)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)
      await expectTopicsVisible(ctx)
    } finally {
      await ctx.close()
    }
  })

  test("SA: a student of another organisation never sees the first organisation's question counts", async ({
    browser,
  }) => {
    const victimCount = await activeQuestions(orgId)
    const ownCount = await activeQuestions(otherOrgId)
    expect(victimCount).toBeGreaterThan(0)
    expect(ownCount).not.toBe(victimCount)
    // Enrolled in the subject's course, so only the organisation scope of `questions` is under test.
    const subject = await admin
      .from('easa_subjects')
      .select('course_id')
      .eq('id', subjectId)
      .single()
    if (subject.error) throw new Error(`subject course: ${subject.error.message}`)
    const enrolment = await admin
      .from('course_enrolments')
      .select('id')
      .eq('user_id', OUTSIDER.id)
      .eq('course_id', subject.data.course_id)
      .is('deleted_at', null)
    expect(enrolment.error).toBeNull()
    expect(enrolment.data).toHaveLength(1)

    const own = await login(browser, STUDENT)
    try {
      await expectTopicsVisible(own)
    } finally {
      await own.close()
    }

    const ctx = await login(browser, OUTSIDER)
    try {
      const counts = await topicCounts(await ctx.request.get(url))
      expect(counts.get(topicId) ?? 0).toBe(ownCount)
    } finally {
      await ctx.close()
    }
  })
})
