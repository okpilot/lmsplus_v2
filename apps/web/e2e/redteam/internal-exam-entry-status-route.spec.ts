/**
 * Red Team Spec: GET /api/internal-exam/entry-status route gates (Vectors OI, OJ, OK, #1778)
 *
 * OI: the route sits outside the proxy.ts matcher. Anonymous, `__recovery_pending=1`, a consent
 * cookie bound to another user, no consent cookie, and a POST. Expected: 401 / 403 / 403 / 403 /
 * 405, no row in any body, `Cache-Control: private, no-store` on every gate response.
 * CONTROL: the same signed-in context with its own cookies gets 200 and its own row.
 *
 * OJ: two students of one sitting poll the route. Expected: each body holds only the caller's
 * code id, every element has exactly {id, admitted, sittingStatus}, no plaintext code; admitting
 * the victim flips only the victim's `admitted`. CONTROL: the peer sees its own row.
 *
 * OK: a student soft-deleted with a live session polls the route. Expected: 403 `inactive`, no
 * rows. CONTROL: 200 with the row before the soft delete.
 *
 * Hermetic: marker-named students; sittings carry EXAM_SITTING_E2E_PREFIX; afterEach restores the
 * OK student's deleted_at and soft-deletes codes, entries, candidates, sittings
 * (cleanupSittingFixtures).
 */

import { type APIResponse, type Browser, type BrowserContext, expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import {
  CONSENT_COOKIE,
  CURRENT_PRIVACY_VERSION,
  CURRENT_TOS_VERSION,
} from '../../lib/consent/versions'
import { must } from '../helpers/narrow'
import { getAdminClient } from '../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedConsentRecords } from './helpers/seed-consent'
import { upsertUser } from './helpers/seed-core'
import { ensureExamConfig, pickSubjectWithQuestions } from './helpers/seed-quiz'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>
type Student = { email: string; password: string; id: string }

const MARKER = 'redteam-entry-status'
const URL = '/api/internal-exam/entry-status'
const NO_STORE = 'private, no-store'
const mk = (n: string) => ({
  email: `${MARKER}-${n}@lmsplus.local`,
  password: `${MARKER}-${n}-2026!`,
  id: '',
})
const VICTIM: Student = mk('victim')
const PEER: Student = mk('peer')
const LEAVER: Student = mk('leaver')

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

async function login(browser: Browser, s: Student): Promise<BrowserContext> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/')
  await page.fill('input[type="email"]', s.email)
  await page.fill('input[type="password"]', s.password)
  await page.click('button[type="submit"]')
  await page.waitForURL('/app/dashboard', { timeout: 30_000 })
  await page.close()
  return context
}

async function setCookie(context: BrowserContext, name: string, value: string): Promise<void> {
  await context.addCookies([
    { name, value, domain: 'localhost', path: '/', httpOnly: true, secure: false, sameSite: 'Lax' },
  ])
}

type Row = { id: string; admitted: boolean; sittingStatus: string }

async function okRows(res: APIResponse): Promise<Row[]> {
  expect(res.status(), await res.text()).toBe(200)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  const body: unknown = await res.json()
  expect(Array.isArray(body)).toBe(true)
  return body as Row[]
}

async function denied(res: APIResponse, status: number, error: string): Promise<void> {
  expect(res.status()).toBe(status)
  expect(res.headers()['cache-control']).toBe(NO_STORE)
  expect(await res.json()).toEqual({ error })
}

test.describe('Red Team: entry-status route gates (OI, OJ, OK)', () => {
  test.setTimeout(120_000)
  let admin: Admin
  let egmontAdmin: SupabaseClient
  let subjectId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  /** One sitting with an entry + issued code per student; returns code id and entry id per student. */
  async function sittingWithCodes(students: Student[]) {
    const sid = await createSittingRpc(egmontAdmin, track.adminId)
    track.sittingIds.push(sid)
    const ids = students.map((s) => s.id)
    const cand = await egmontAdmin.rpc('add_exam_sitting_candidates', {
      p_sitting_id: sid,
      p_user_ids: ids,
    })
    if (cand.error) throw new Error(`candidates: ${cand.error.message}`)
    const ent = await egmontAdmin.rpc('add_exam_sitting_entries', {
      p_sitting_id: sid,
      p_user_ids: ids,
      p_subject_ids: ids.map(() => subjectId),
    })
    if (ent.error) throw new Error(`entries: ${ent.error.message}`)
    const iss = await egmontAdmin.rpc('issue_sitting_exam_codes', { p_sitting_id: sid })
    if (iss.error) throw new Error(`issue: ${iss.error.message}`)
    const { data: ents, error: eErr } = await admin
      .from('exam_sitting_entries')
      .select('id, user_id')
      .eq('sitting_id', sid)
      .is('deleted_at', null)
    if (eErr || !ents) throw new Error(`entries read: ${eErr?.message}`)
    const { data: codes, error: cErr } = await admin
      .from('internal_exam_codes')
      .select('id, code, sitting_entry_id')
      .in(
        'sitting_entry_id',
        ents.map((e) => e.id),
      )
      .is('deleted_at', null)
    if (cErr || !codes) throw new Error(`codes read: ${cErr?.message}`)
    const byUser = new Map<string, { entryId: string; codeId: string; code: string }>()
    for (const e of ents) {
      const mine = codes.filter((c) => c.sitting_entry_id === e.id)
      if (mine.length !== 1) throw new Error(`entry ${e.id}: ${mine.length} codes`)
      const only = must(mine[0], `entry ${e.id}: code`)
      byUser.set(e.user_id, { entryId: e.id, codeId: only.id, code: only.code })
    }
    return { sid, byUser }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    track.adminId = a.adminUserId
    for (const s of [VICTIM, PEER, LEAVER]) {
      s.id = await upsertUser(admin, s.email, s.password, a.orgId)
      const { error } = await admin.from('users').update({ deleted_at: null }).eq('id', s.id)
      if (error) throw new Error(`revive ${s.email}: ${error.message}`)
      await seedConsentIfAbsent(admin, s.id)
    }
    const picked = await pickSubjectWithQuestions(admin, { orgId: a.orgId })
    subjectId = picked.subjectId
    await ensureExamConfig(a.orgId, picked.subjectId, picked.topicId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
  })

  test.afterEach(async () => {
    const errors: string[] = []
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
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`entry-status afterEach: ${errors.join('; ')}`)
  })

  test('OI: anonymous, recovery-pending, foreign or missing consent cookie and POST are refused', async ({
    browser,
    playwright,
  }) => {
    const { byUser } = await sittingWithCodes([VICTIM])
    const own = byUser.get(VICTIM.id)
    if (!own) throw new Error('victim code missing')

    const anon = await playwright.request.newContext({ baseURL: 'http://localhost:3000' })
    try {
      await denied(await anon.get(URL), 401, 'unauthenticated')
    } finally {
      await anon.dispose()
    }

    const ctx = await login(browser, VICTIM)
    try {
      const control = await okRows(await ctx.request.get(URL))
      expect(control).toContainEqual({
        id: own.codeId,
        admitted: false,
        sittingStatus: 'scheduled',
      })

      await setCookie(ctx, '__recovery_pending', '1')
      await denied(await ctx.request.get(URL), 403, 'recovery_pending')
      await setCookie(ctx, '__recovery_pending', '0')
      expect((await okRows(await ctx.request.get(URL))).map((r) => r.id)).toContain(own.codeId)

      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(PEER.id))
      await denied(await ctx.request.get(URL), 403, 'consent_required')
      await setCookie(ctx, CONSENT_COOKIE, `${CURRENT_TOS_VERSION}:${CURRENT_PRIVACY_VERSION}`)
      await denied(await ctx.request.get(URL), 403, 'consent_required')
      const kept = (await ctx.cookies()).filter((c) => c.name !== CONSENT_COOKIE)
      await ctx.clearCookies()
      await ctx.addCookies(kept)
      await denied(await ctx.request.get(URL), 403, 'consent_required')

      await setCookie(ctx, CONSENT_COOKIE, buildConsentCookieValue(VICTIM.id))
      expect((await okRows(await ctx.request.get(URL))).map((r) => r.id)).toContain(own.codeId)

      const post = await ctx.request.post(URL, { data: {} })
      expect(post.status()).toBe(405)
      expect(await post.text()).not.toContain(own.codeId)
    } finally {
      await ctx.close()
    }
  })

  test('OJ: each student sees only its own code row, no plaintext code, own admission only', async ({
    browser,
  }) => {
    const { sid, byUser } = await sittingWithCodes([VICTIM, PEER])
    const v = byUser.get(VICTIM.id)
    const p = byUser.get(PEER.id)
    if (!v || !p) throw new Error('codes missing')

    const vCtx = await login(browser, VICTIM)
    const pCtx = await login(browser, PEER)
    try {
      const vRes = await vCtx.request.get(URL)
      const vText = await vRes.text()
      const vRows = await okRows(vRes)
      expect(vRows.map((r) => r.id)).toContain(v.codeId)
      expect(vRows.map((r) => r.id)).not.toContain(p.codeId)
      expect(vText).not.toContain(v.code)
      expect(vText).not.toContain(p.code)
      for (const r of vRows)
        expect(Object.keys(r).sort()).toEqual(['admitted', 'id', 'sittingStatus'])

      const pRows = await okRows(await pCtx.request.get(URL))
      expect(pRows).toContainEqual({ id: p.codeId, admitted: false, sittingStatus: 'scheduled' })
      expect(pRows.map((r) => r.id)).not.toContain(v.codeId)

      const start = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
      expect(start.error?.message ?? null).toBeNull()
      const adm = await egmontAdmin.rpc('admit_sitting_entry', { p_entry_id: v.entryId })
      expect(adm.error?.message ?? null).toBeNull()

      const vAfter = await okRows(await vCtx.request.get(URL))
      expect(vAfter).toContainEqual({ id: v.codeId, admitted: true, sittingStatus: 'open' })
      const pAfter = await okRows(await pCtx.request.get(URL))
      expect(pAfter).toContainEqual({ id: p.codeId, admitted: false, sittingStatus: 'open' })
      expect(pAfter.map((r) => r.id)).not.toContain(v.codeId)
    } finally {
      await vCtx.close()
      await pCtx.close()
    }
  })

  test('OK: a soft-deleted student with a live session gets 403 inactive and no rows', async ({
    browser,
  }) => {
    const { byUser } = await sittingWithCodes([LEAVER])
    const own = byUser.get(LEAVER.id)
    if (!own) throw new Error('leaver code missing')

    const ctx = await login(browser, LEAVER)
    try {
      const control = await okRows(await ctx.request.get(URL))
      expect(control.map((r) => r.id)).toContain(own.codeId)

      const { data, error } = await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', LEAVER.id)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)

      const res = await ctx.request.get(URL)
      const text = await res.text()
      expect(res.status()).toBe(403)
      expect(res.headers()['cache-control']).toBe(NO_STORE)
      expect(JSON.parse(text)).toEqual({ error: 'inactive' })
      expect(text).not.toContain(own.codeId)
    } finally {
      await ctx.close()
    }
  })
})
