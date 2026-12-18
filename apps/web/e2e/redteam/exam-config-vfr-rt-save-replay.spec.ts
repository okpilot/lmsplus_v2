/**
 * Red Team Spec: `saveVfrRtExamConfig` (#2206) replayed and the RT exam_configs row written
 * directly (Vectors SF, SG, SH, SI).
 *
 * Start state of every test: egmont's active RT exam_configs row exists with `enabled = false`
 * and full pools (`seedVfrRtPool`).
 * - SF: a student replays the admin's captured action on two URLs → row stays disabled.
 * - SG: the admin replays it with extra keys (time, pass mark, organisation, parts) → refused.
 * - SH: an admin of another org replays it for the RT subject → refused, egmont row unchanged,
 *   no RT row in the other org.
 * - SI: a student UPDATEs the RT row directly (`enabled`, `parts_config`) → no row changes.
 * CONTROL in each: the egmont admin's clean call turns the row on (SF, SG, SH) or changes
 * `parts_config` (SI).
 *
 * Hermetic: `seedVfrRtPool` marks its questions with its marker; `afterEach` re-disables the row,
 * `afterAll` runs `cleanupVfrRtPool`, which soft-deletes a row it created or restores the prior
 * settings of a row it reused, and restores `parts_config`.
 */

import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
  seedRedTeamUsers,
} from './helpers/seed-users'
import { cleanupVfrRtPool, seedVfrRtPool, type VfrRtPool } from './helpers/seed-vfr-rt-pool'
import {
  buildReplayHeaders,
  postServerAction,
  signInViaForm,
  watchServerActions,
} from './server-action-capture'

type Admin = ReturnType<typeof getAdminClient>
type Creds = { email: string; password: string }
type RowState = { enabled: boolean; parts_config: unknown; time: number; pass: number }

const BASE_URL = 'http://localhost:3000'
const CONFIG_URL = `${BASE_URL}/app/admin/exam-config`
const DASHBOARD_URL = `${BASE_URL}/app/dashboard`
const RT_CARD = /VFR Radiotelephony \(Slovenia\)/
const FOLLOW = 5

async function signedInContext(
  browser: Browser,
  userId: string,
  creds: Creds,
): Promise<BrowserContext> {
  const ctx = await browser.newContext({ storageState: undefined })
  await ctx.addCookies([
    { name: CONSENT_COOKIE, value: buildConsentCookieValue(userId), url: BASE_URL },
  ])
  const page = await ctx.newPage()
  await signInViaForm(page, creds)
  await page.close()
  return ctx
}

async function rowState(admin: Admin, id: string): Promise<RowState> {
  const { data, error } = await admin
    .from('exam_configs')
    .select('enabled, parts_config, time_limit_seconds, pass_mark, deleted_at')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`exam_config re-read: ${error?.message ?? 'no row'}`)
  if (data.deleted_at !== null) throw new Error('exam_config re-read: row soft-deleted')
  return {
    enabled: data.enabled,
    parts_config: data.parts_config,
    time: Number(data.time_limit_seconds),
    pass: Number(data.pass_mark),
  }
}

async function setRow(admin: Admin, id: string, patch: Record<string, unknown>): Promise<void> {
  const { data, error } = await admin
    .from('exam_configs')
    .update(patch)
    .eq('id', id)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`exam_config set: ${error.message}`)
  if (data?.length !== 1) throw new Error(`exam_config set: ${data?.length ?? 0} rows`)
}

async function activeRtRows(admin: Admin, orgId: string, subjectId: string): Promise<number> {
  const { count, error } = await admin
    .from('exam_configs')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .eq('subject_id', subjectId)
    .is('deleted_at', null)
  if (error) throw new Error(`exam_config count: ${error.message}`)
  return count ?? 0
}

test.describe('Red Team: VFR RT exam config save replay (SF, SG, SH, SI)', () => {
  test.setTimeout(120_000)

  let admin: Admin
  let pool: VfrRtPool | undefined
  let orgId = ''
  let otherOrgId = ''
  let priorParts: unknown
  let adminCtx: BrowserContext
  let studentCtx: BrowserContext
  let otherAdminCtx: BrowserContext
  let headers: Record<string, string>
  let actionId: string

  const invoke = (ctx: BrowserContext, url: string, arg: Record<string, unknown>) =>
    postServerAction(ctx.request, {
      url,
      headers,
      id: actionId,
      origin: BASE_URL,
      arg,
      maxRedirects: FOLLOW,
    })
  const configId = () => {
    if (!pool) throw new Error('pool not seeded')
    return pool.configId
  }

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000)
    admin = getAdminClient()
    const att = await seedRedTeamUsers()
    const a = await seedRedTeamAdmin()
    const other = await seedCrossOrgAdmin()
    orgId = a.orgId
    otherOrgId = other.orgId
    pool = await seedVfrRtPool({ admin, orgId, adminUserId: a.adminUserId })
    priorParts = (await rowState(admin, pool.configId)).parts_config
    await setRow(admin, pool.configId, { enabled: false })
    expect(await activeRtRows(admin, otherOrgId, pool.subjectId)).toBe(0)

    adminCtx = await signedInContext(browser, a.adminUserId, {
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
    })
    const page = await adminCtx.newPage()
    const watch = watchServerActions(page)
    await page.goto('/app/admin/exam-config')
    await page.getByRole('button', { name: RT_CARD }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('switch', { name: 'Enable exam mode for this subject' }).click()
    await expect(dialog.getByText('All question pools are full.')).toBeVisible({ timeout: 15_000 })
    await dialog.getByRole('button', { name: 'Save Config' }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
    const ids = await watch.settle()
    await page.close()
    const h = watch.headers()
    const id = ids.get('saveVfrRtExamConfig')
    if (!h || !id) throw new Error(`actions not captured: ${[...ids.keys()]}`)
    expect(h['next-action']).toBe(id)
    headers = h
    actionId = id
    expect((await rowState(admin, pool.configId)).enabled).toBe(true)
    await setRow(admin, pool.configId, { enabled: false })

    studentCtx = await signedInContext(browser, att.attackerUserId, {
      email: ATTACKER_EMAIL,
      password: ATTACKER_PASSWORD,
    })
    otherAdminCtx = await signedInContext(browser, other.adminUserId, {
      email: other.email,
      password: other.password,
    })
  })

  test.afterEach(async () => {
    if (!pool) return
    await setRow(admin, pool.configId, { enabled: false, parts_config: priorParts })
  })

  test.afterAll(async () => {
    const errors: string[] = []
    for (const ctx of [adminCtx, studentCtx, otherAdminCtx]) await ctx?.close().catch(() => {})
    if (pool) {
      try {
        await setRow(admin, pool.configId, { parts_config: priorParts })
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    try {
      await cleanupVfrRtPool({ admin, orgId, pool })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  test('SF: a student replay of saveVfrRtExamConfig leaves exam mode off; the admin replay turns it on', async () => {
    const arg = { subjectId: pool?.subjectId, enabled: true }
    for (const url of [CONFIG_URL, DASHBOARD_URL]) {
      expect((await rowState(admin, configId())).enabled, url).toBe(false)
      const probe = await studentCtx.request.post(url, {
        headers: buildReplayHeaders(headers, actionId, BASE_URL),
        data: JSON.stringify([arg]),
        maxRedirects: 0,
      })
      expect(probe.headers()['x-action-redirect'], url).toContain('/app/dashboard')
      const body = await invoke(studentCtx, url, arg)
      expect(body, url).not.toContain('"success":true')
      expect((await rowState(admin, configId())).enabled, url).toBe(false)
    }

    // CONTROL: the admin's identical replay turns exam mode on.
    expect(await invoke(adminCtx, CONFIG_URL, arg)).toContain('"success":true')
    expect((await rowState(admin, configId())).enabled).toBe(true)
  })

  test('SG: an admin replay with extra keys is refused; the clean replay keeps the fixed 1800 s / 75', async () => {
    const before = await rowState(admin, configId())
    expect(before.enabled).toBe(false)
    const extras: Record<string, unknown>[] = [
      { timeLimitSeconds: 60 },
      { passMark: 1 },
      { organizationId: otherOrgId },
      { partsConfig: { part1: { count: 1 } } },
    ]
    for (const extra of extras) {
      const body = await invoke(adminCtx, CONFIG_URL, {
        subjectId: pool?.subjectId,
        enabled: true,
        ...extra,
      })
      const key = Object.keys(extra)[0]
      expect(body, key).toContain('Invalid input')
      expect(body, key).not.toContain('"success":true')
      expect(await rowState(admin, configId()), key).toEqual(before)
    }

    // CONTROL: the clean replay turns exam mode on and stores nothing from the client.
    expect(
      await invoke(adminCtx, CONFIG_URL, { subjectId: pool?.subjectId, enabled: true }),
    ).toContain('"success":true')
    expect(await rowState(admin, configId())).toEqual({ ...before, enabled: true })
  })

  test('SH: another org admin replay for the RT subject leaves egmont and its own org without an enabled RT exam', async () => {
    const subjectId = pool?.subjectId
    if (!subjectId) throw new Error('pool not seeded')
    const before = await rowState(admin, configId())
    expect(before.enabled).toBe(false)
    expect(await activeRtRows(admin, otherOrgId, subjectId)).toBe(0)

    const body = await invoke(otherAdminCtx, CONFIG_URL, { subjectId, enabled: true })
    expect(body).not.toContain('"success":true')
    // The readiness check counted the other org's (empty) pools, not egmont's full ones.
    expect(body).toContain('Cannot turn on exam mode.')
    expect(body).toContain('Part 1 (P1_ACRONYMS): 0 questions, 8 needed.')
    expect(await rowState(admin, configId())).toEqual(before)
    expect(await activeRtRows(admin, otherOrgId, subjectId)).toBe(0)

    // CONTROL: the egmont admin's identical call turns egmont's exam mode on.
    expect(await invoke(adminCtx, CONFIG_URL, { subjectId, enabled: true })).toContain(
      '"success":true',
    )
    expect((await rowState(admin, configId())).enabled).toBe(true)
  })

  test('SI: a student direct UPDATE of the RT exam_configs row changes nothing; the admin UPDATE does', async () => {
    const before = await rowState(admin, configId())
    expect(before.enabled).toBe(false)
    const patch = { enabled: true, parts_config: { part1: { count: 1 } } }

    const student: SupabaseClient = await createAuthenticatedClient(
      ATTACKER_EMAIL,
      ATTACKER_PASSWORD,
    )
    const { data: hit, error: hitErr } = await student
      .from('exam_configs')
      .update(patch)
      .eq('id', configId())
      .select('id')
    expect(hitErr === null ? (hit ?? []) : []).toHaveLength(0)
    expect(await rowState(admin, configId())).toEqual(before)

    // CONTROL: the admin's identical UPDATE changes the row.
    const adminClient = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    const { data: ok, error: okErr } = await adminClient
      .from('exam_configs')
      .update(patch)
      .eq('id', configId())
      .select('id')
    expect(okErr).toBeNull()
    expect(ok).toHaveLength(1)
    const after = await rowState(admin, configId())
    expect(after.enabled).toBe(true)
    expect(after.parts_config).toEqual(patch.parts_config)
  })
})
