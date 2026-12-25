// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: extendAttempt Server Action replay (Vector QL, #1778)
 *
 * Attempt A1 runs in sitting S1 (invigilator D); decoy A2 runs in sitting S2 (invigilator B).
 * The extendAttempt action id and headers are captured from the egmont admin extending A2 via the
 * roster UI. Attack: replays targeting A1 by the shared student, by B carrying `sittingId: S2`
 * (a sitting B does invigilate), by a cross-org admin, and by D with `seconds: 1800`.
 * Expected: no `"success":true`; A1 extra_seconds 0; no time_extended audit row for A1.
 * CONTROL: D's replay (`sittingId: S1`, +300) succeeds; A1 extra_seconds 300; one audit row by D.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; reasons carry MARKER. afterAll soft-deletes
 * the sessions, then cleanupSittingFixtures.
 */

import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { randomCode } from '../helpers/code-gen'
import { getAdminClient } from '../helpers/supabase'
import { skipIfSeededDayEnded, skipNearUtcRollover } from '../helpers/utc-rollover'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  insertEntry,
  insertMarkedSubject,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_NOTE_MARKER } from './helpers/seed-markers'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
  seedRedTeamUsers,
} from './helpers/seed-users'
import { postServerAction, signInViaForm, watchServerActions } from './server-action-capture'

type Admin = ReturnType<typeof getAdminClient>
type Creds = { email: string; password: string }

const BASE_URL = 'http://localhost:3000'
const MARKER = E2E_REDTEAM_NOTE_MARKER
const EVENT = 'internal_exam.time_extended'
const USER = 'redteam-ql'
const cred = (tag: string): Creds => ({
  email: `${USER}-${tag}@lmsplus.local`,
  password: `${USER}-${tag}-2026!`,
})
const INS_B = cred('b')
const INS_D = cred('d')
const STU_1 = cred('s1')
const STU_2 = cred('s2')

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

async function extraOf(admin: Admin, id: string): Promise<number> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('extra_seconds')
    .eq('id', id)
    .single()
  if (error || !data) throw new Error(`session ${id}: ${error?.message}`)
  return data.extra_seconds as number
}

async function extendActors(admin: Admin, sessionId: string): Promise<string[]> {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id')
    .eq('event_type', EVENT)
    .eq('resource_id', sessionId)
  if (error) throw new Error(`audit ${sessionId}: ${error.message}`)
  return (data ?? []).map((r) => r.actor_id as string)
}

test.describe('Red Team: extendAttempt Server Action replay (QL)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmont: SupabaseClient
  let orgId: string
  let adminId: string
  let insDId: string
  let s1: string
  let s2: string
  let a1: string
  let a2: string
  let headers: Record<string, string>
  let actionId: string
  const contexts: Record<string, BrowserContext> = {}
  let seededAt: Date
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function runningAttempt(invigilatorId: string, studentId: string) {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmont, invigilatorId)
    track.sittingIds.push(sid)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: studentId, subjectId })
    const start = await egmont.rpc('start_exam_sitting', { p_sitting_id: sid })
    if (start.error) throw new Error(`start: ${start.error.message}`)
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [] },
        total_questions: 0,
        time_limit_seconds: 3600,
        started_at: new Date(Date.now() - 60_000).toISOString(),
      })
      .select('id')
      .single()
    if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
    const sessionId = s.data.id as string
    sessionIds.push(sessionId)
    const c = await admin.from('internal_exam_codes').insert({
      code: randomCode(),
      organization_id: orgId,
      issued_by: adminId,
      sitting_entry_id: eid,
      student_id: studentId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    return { sid, sessionId }
  }

  const invoke = (who: string, arg: Record<string, unknown>) =>
    postServerAction((contexts[who] as BrowserContext).request, {
      url: `${BASE_URL}/app/invigilation/${s2}`,
      headers,
      id: actionId,
      origin: BASE_URL,
      arg,
    })

  test.beforeEach(() => {
    skipNearUtcRollover()
    skipIfSeededDayEnded(seededAt)
  })

  test.beforeAll(async ({ browser }) => {
    admin = getAdminClient()
    const att = await seedRedTeamUsers()
    const a = await seedRedTeamAdmin()
    const cross = await seedCrossOrgAdmin()
    expect(cross.orgId).not.toBe(a.orgId)
    orgId = a.orgId
    adminId = a.adminUserId
    track.adminId = a.adminUserId
    const insBId = await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
    insDId = await upsertUser(admin, INS_D.email, INS_D.password, orgId, 'instructor')
    for (const id of [insBId, insDId]) {
      const { error } = await admin.from('users').update({ deleted_at: null }).eq('id', id)
      if (error) throw new Error(`users ${id}: ${error.message}`)
    }
    const stu1 = await upsertUser(admin, STU_1.email, STU_1.password, orgId)
    const stu2 = await upsertUser(admin, STU_2.email, STU_2.password, orgId)
    egmont = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    ;({ sid: s1, sessionId: a1 } = await runningAttempt(insDId, stu1))
    seededAt = new Date()
    ;({ sid: s2, sessionId: a2 } = await runningAttempt(insBId, stu2))

    contexts.admin = await signedInContext(browser, adminId, {
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
    })
    const page = await contexts.admin.newPage()
    const watch = watchServerActions(page)
    await page.goto(`/app/invigilation/${s2}`)
    const row = page.locator('tbody tr', { hasText: `Red Team ${USER}-s2` })
    await row.getByRole('button', { name: /^Actions for / }).click()
    await page.getByRole('menuitem', { name: 'Extend time' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill(`${MARKER} capture`)
    await dialog.getByRole('button', { name: 'Extend time' }).click()
    await expect(dialog).toHaveCount(0, { timeout: 15_000 })
    const ids = await watch.settle()
    await page.close()
    const h = watch.headers()
    const id = ids.get('extendAttempt')
    if (!h || !id) throw new Error(`actions not captured: ${[...ids.keys()]}`)
    expect(h['next-action']).toBe(id)
    expect(await extraOf(admin, a2)).toBe(300)
    headers = h
    actionId = id

    contexts.student = await signedInContext(browser, att.attackerUserId, {
      email: ATTACKER_EMAIL,
      password: ATTACKER_PASSWORD,
    })
    contexts.b = await signedInContext(browser, insBId, INS_B)
    contexts.cross = await signedInContext(browser, cross.adminUserId, cross)
    contexts.d = await signedInContext(browser, insDId, INS_D)
  })

  test.afterAll(async () => {
    const errors: string[] = []
    for (const ctx of Object.values(contexts)) await ctx.close().catch(() => {})
    if (sessionIds.length > 0) {
      try {
        const { error } = await admin
          .from('quiz_sessions')
          .update({ deleted_at: new Date().toISOString() })
          .in('id', sessionIds)
          .is('deleted_at', null)
          .select('id')
        if (error) errors.push(`sessions: ${error.message}`)
      } catch (e) {
        errors.push(`sessions: ${e instanceof Error ? e.message : String(e)}`)
      } finally {
        sessionIds.length = 0
      }
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`QL afterAll: ${errors.join('; ')}`)
  })

  test('QL: replays by student, non-invigilator, cross-org admin and a non-preset are refused', async () => {
    expect(await extraOf(admin, a1)).toBe(0)
    const arg = (sittingId: string, seconds: number, tag: string) => ({
      sessionId: a1,
      sittingId,
      seconds,
      reason: `${MARKER} ${tag}`,
    })
    const gone = 'This attempt is no longer in your sitting.'
    const probes: [string, Record<string, unknown>, string | null][] = [
      ['student', arg(s1, 300, 'student'), null],
      ['b', arg(s2, 300, 'b own sitting'), gone],
      ['b', arg(s1, 300, 'b target sitting'), gone],
      ['cross', arg(s1, 300, 'cross'), gone],
      ['d', arg(s1, 1800, 'd non-preset'), 'Invalid input'],
    ]
    for (const [who, a, expected] of probes) {
      const body = await invoke(who, a)
      const label = `${who} ${String(a.reason)}`
      expect(body, label).not.toContain('"success":true')
      if (expected) expect(body, label).toContain(expected)
    }
    expect(await extraOf(admin, a1)).toBe(0)
    expect(await extendActors(admin, a1)).toEqual([])

    // CONTROL: the sitting's invigilator D extends A1 by 300 through the same replay.
    const ok = await invoke('d', arg(s1, 300, 'd control'))
    expect(ok).toContain('"success":true')
    expect(await extraOf(admin, a1)).toBe(300)
    expect(await extendActors(admin, a1)).toEqual([insDId])
  })
})
