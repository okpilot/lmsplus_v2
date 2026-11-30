/**
 * Red Team Spec: GET /api/invigilation/attempt-notes route gates (Vectors OZ, PA, #1778)
 *
 * OZ: the route sits outside the proxy.ts matcher. Anonymous, `__recovery_pending=1`, a consent
 * cookie bound to another user, no consent cookie, a malformed / repeated / extra query param and
 * a POST. Expected: 401 / 403 / 403 / 403 / 400 / 405, no note text in any body,
 * `Cache-Control: private, no-store` on every gate response.
 * CONTROL: the invigilator with its own cookies gets 200 and the note.
 *
 * PA: the attempt's student, a same-org instructor who does not invigilate the sitting and a
 * cross-org admin call the route with the attempt's session id. Expected: 403 `forbidden`,
 * 404 `not_found`, 404 `not_found`; no note text in any body. CONTROL: the invigilator and the
 * org admin get 200 with exactly the note's public keys.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; note text carries MARKER. afterEach
 * soft-deletes notes, session, then cleanupSittingFixtures (per-step accumulator).
 */

import { type APIResponse, type Browser, type BrowserContext, expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import {
  CONSENT_COOKIE,
  CURRENT_PRIVACY_VERSION,
  CURRENT_TOS_VERSION,
} from '../../lib/consent/versions'
import { insertPassedSession } from '../../lib/integration-support/passed-session'
import { randomCode } from '../helpers/code-gen'
import { getAdminClient } from '../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  insertEntry,
  insertMarkedSubject,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedConsentRecords } from './helpers/seed-consent'
import { upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_NOTE_MARKER } from './helpers/seed-markers'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>
type Creds = { email: string; password: string; id: string }

const MARKER = E2E_REDTEAM_NOTE_MARKER
const USER = 'redteam-noteroute'
const ROUTE = '/api/invigilation/attempt-notes'
const NO_STORE = 'private, no-store'
const NOTE_KEYS = [
  'authorId',
  'authorName',
  'createdAt',
  'editedAt',
  'editedByName',
  'id',
  'text',
].sort()
const mk = (n: string): Creds => ({
  email: `${USER}-${n}@lmsplus.local`,
  password: `${USER}-${n}-2026!`,
  id: '',
})
const INS_B = mk('b')
const INS_C = mk('c')
const STU = mk('student')
const ADMIN: Creds = { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, id: '' }
const CROSS: Creds = { email: '', password: '', id: '' }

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

type Body = { notes: Record<string, unknown>[]; totalCount: number }

async function okBody(res: APIResponse): Promise<Body> {
  expect(res.status(), await res.text()).toBe(200)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  return (await res.json()) as Body
}

async function denied(res: APIResponse, status: number, error: string): Promise<void> {
  const text = await res.text()
  expect(res.status(), text).toBe(status)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  expect(JSON.parse(text)).toEqual({ error })
  expect(text).not.toContain(MARKER)
}

test.describe('Red Team: attempt-notes route gates (OZ, PA)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let insC: SupabaseClient
  let orgId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  /** Open sitting invigilated by C with one consumed attempt of STU and one note by C. */
  async function attemptWithNote(): Promise<{ sessionId: string; text: string }> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const cfg = await admin.from('exam_configs').insert({
      organization_id: orgId,
      subject_id: subjectId,
      enabled: true,
      total_questions: 10,
      time_limit_seconds: 3600,
      pass_mark: 75,
    })
    if (cfg.error) throw new Error(`exam_configs: ${cfg.error.message}`)
    const sid = await createSittingRpc(egmontAdmin, INS_C.id)
    track.sittingIds.push(sid)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: STU.id, subjectId })
    const start = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    if (start.error) throw new Error(`start: ${start.error.message}`)
    const sessionId = await insertPassedSession(admin, {
      orgId,
      userId: STU.id,
      subjectId,
      score: 90,
      endedAt: new Date(Date.now() - 60_000),
    })
    sessionIds.push(sessionId)
    const code = await admin.from('internal_exam_codes').insert({
      code: randomCode(),
      organization_id: orgId,
      issued_by: ADMIN.id,
      sitting_entry_id: eid,
      student_id: STU.id,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (code.error) throw new Error(`code: ${code.error.message}`)
    const text = `${MARKER} route ${sessionId}`
    const add = await insC.rpc('add_attempt_note', { p_session_id: sessionId, p_text: text })
    if (add.error) throw new Error(`add note: ${add.error.message}`)
    return { sessionId, text }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const c = await seedCrossOrgAdmin()
    orgId = a.orgId
    ADMIN.id = a.adminUserId
    track.adminId = a.adminUserId
    Object.assign(CROSS, { email: c.email, password: c.password, id: c.adminUserId })
    STU.id = await upsertUser(admin, STU.email, STU.password, orgId)
    INS_B.id = await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
    INS_C.id = await upsertUser(admin, INS_C.email, INS_C.password, orgId, 'instructor')
    for (const u of [STU, INS_B, INS_C, ADMIN, CROSS]) await seedConsentIfAbsent(admin, u.id)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    insC = await createAuthenticatedClient(INS_C.email, INS_C.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const now = new Date().toISOString()
    const sess = sessionIds.splice(0)
    const steps: [
      string,
      () => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
    ][] = [
      [
        'notes',
        () =>
          admin
            .from('exam_attempt_notes')
            .update({ deleted_at: now, deleted_by: ADMIN.id })
            .in('session_id', sess)
            .is('deleted_at', null)
            .select('id'),
      ],
      [
        'sessions',
        () =>
          admin
            .from('quiz_sessions')
            .update({ deleted_at: now })
            .in('id', sess)
            .is('deleted_at', null)
            .select('id'),
      ],
    ]
    for (const [label, run] of steps) {
      try {
        const { data, error } = await run()
        if (error) errors.push(`${label}: ${error.message}`)
        else if (data && data.length > 0)
          console.log(`cleanup ${label}: soft-deleted ${data.length} row(s)`)
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`attempt-notes route afterEach: ${errors.join('; ')}`)
  })

  test('OZ: anonymous, recovery-pending, foreign or missing consent, bad query and POST are refused', async ({
    browser,
    playwright,
  }) => {
    const { sessionId, text } = await attemptWithNote()
    const url = `${ROUTE}?sessionId=${sessionId}`

    const anon = await playwright.request.newContext({ baseURL: 'http://localhost:3000' })
    try {
      await denied(await anon.get(url), 401, 'unauthenticated')
    } finally {
      await anon.dispose()
    }

    const ctx = await login(browser, INS_C)
    try {
      const control = await okBody(await ctx.request.get(url))
      expect(control.notes.map((n) => n.text)).toEqual([text])

      await setCookie(ctx, '__recovery_pending', '1')
      await denied(await ctx.request.get(url), 403, 'recovery_pending')
      await setCookie(ctx, '__recovery_pending', '0')
      expect((await okBody(await ctx.request.get(url))).notes).toHaveLength(1)

      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(STU.id))
      await denied(await ctx.request.get(url), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, `${CURRENT_TOS_VERSION}:${CURRENT_PRIVACY_VERSION}`)
      await denied(await ctx.request.get(url), 403, 'consent_required')
      const kept = (await ctx.cookies()).filter((c) => c.name !== CONSENT_COOKIE)
      await ctx.clearCookies()
      await ctx.addCookies(kept)
      await denied(await ctx.request.get(url), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(INS_C.id))
      expect((await okBody(await ctx.request.get(url))).notes).toHaveLength(1)

      for (const bad of [
        ROUTE,
        `${ROUTE}?sessionId=not-a-uuid`,
        `${ROUTE}?sessionId=${sessionId}&sessionId=${sessionId}`,
        `${ROUTE}?sessionId=${sessionId}&sittingId=${sessionId}`,
      ]) {
        await denied(await ctx.request.get(bad), 400, 'invalid_input')
      }

      const post = await ctx.request.post(url, { data: { sessionId, text: `${MARKER} post` } })
      expect(post.status()).toBe(405)
      expect(await post.text()).not.toContain(MARKER)
      const { data, error } = await admin
        .from('exam_attempt_notes')
        .select('note')
        .eq('session_id', sessionId)
        .is('deleted_at', null)
      expect(error).toBeNull()
      expect((data ?? []).map((r) => r.note)).toEqual([text])
    } finally {
      await ctx.close()
    }
  })

  test('PA: the student, a non-invigilating instructor and a cross-org admin get no notes', async ({
    browser,
  }) => {
    const { sessionId, text } = await attemptWithNote()
    const url = `${ROUTE}?sessionId=${sessionId}`

    // CONTROL: the invigilator and the org admin read exactly the public note keys.
    for (const who of [INS_C, ADMIN]) {
      const ctx = await login(browser, who)
      try {
        const body = await okBody(await ctx.request.get(url))
        expect(body.totalCount).toBe(1)
        expect(body.notes).toHaveLength(1)
        expect(Object.keys(body.notes[0] ?? {}).sort()).toEqual(NOTE_KEYS)
        expect(body.notes[0]).toMatchObject({ text, authorId: INS_C.id, editedAt: null })
      } finally {
        await ctx.close()
      }
    }

    for (const [who, status, error] of [
      [STU, 403, 'forbidden'],
      [INS_B, 404, 'not_found'],
      [CROSS, 404, 'not_found'],
    ] as const) {
      const ctx = await login(browser, who)
      try {
        await denied(await ctx.request.get(url), status, error)
      } finally {
        await ctx.close()
      }
    }
  })
})
