// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: the manual-close guard `attempts_running` (Vectors RI, RJ, RK, RL, RM, #1397)
 *
 * Fixture: an open sitting invigilated by instructor D with one running attempt and one unused code.
 *
 * RI (rls-bypass): the org admin and D write exam_sittings (close, soft-delete, back-date), the
 *   entry, the code and the session directly over PostgREST. Expected: nothing changes.
 *   CONTROL: the same back-date by service role makes a staff read close a sibling sitting while
 *   its attempt runs.
 * RJ (enumeration): a non-invigilator instructor, a cross-org admin and the student call
 *   close_exam_sitting. Expected: never `attempts_running`; no side effect.
 *   CONTROL: D gets `attempts_running`, also with no side effect.
 * RK (mass-assignment): the attempt's owner writes it out of the running count.
 *   Expected: D's close stays `attempts_running`.
 *   CONTROL: the same deleted_at written by service role lets D close.
 * RL (sibling-guard-gap): the admin removes the running entry or candidate, voids the code, cancels
 *   or re-dates the sitting. Expected: every call is refused and close stays `attempts_running`.
 *   CONTROL: the same calls succeed on a sitting without an attempt.
 * RM (sibling-guard-gap): both closeSitting Server Actions are replayed past the disabled button.
 *   Expected: refused with the running reason for staff of the sitting, without it for others.
 *   CONTROL: the same replays close the sittings once the attempts ended.
 *
 * Hermetic: sessions carry `config.e2e_marker`; sittings carry EXAM_SITTING_E2E_PREFIX; afterEach
 * soft-deletes both.
 */

import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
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
import { upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_CLOSE_GUARD_MARKER } from './helpers/seed-markers'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'
import { postServerAction, signInViaForm, watchServerActions } from './server-action-capture'

type Admin = ReturnType<typeof getAdminClient>
type Creds = { email: string; password: string }
type Fixture = {
  sid: string
  runnerId: string
  waiterId: string
  entryId: string
  codeId: string
  sessionId: string
  waitEntryId: string
  waitCodeId: string
}

const BASE_URL = 'http://localhost:3000'
const MARKER = E2E_REDTEAM_CLOSE_GUARD_MARKER
const USER = 'redteam-closeguard'
const RUNNING_TEXT = 'An exam in this sitting is still running.'
const DAY_MS = 24 * 60 * 60 * 1000
const cred = (tag: string): Creds => ({
  email: `${USER}-${tag}@lmsplus.local`,
  password: `${USER}-${tag}-2026!`,
})
const INS_B = cred('b')
const INS_D = cred('d')
const RUNNERS = [cred('r0'), cred('r1')] as const
const WAITER = cred('w')

const isoIn = (ms: number) => new Date(Date.now() + ms).toISOString()

async function close(client: SupabaseClient, sid: string): Promise<string> {
  const { data, error } = await client.rpc('close_exam_sitting', { p_sitting_id: sid })
  if (error) return error.message
  // Closable fixtures hold one unused code, and its entry is the one absentee.
  expect(data).toEqual([
    { closed_at: expect.any(String), codes_voided: 1, attempts_running: 0, absent_count: 1 },
  ])
  return 'closed'
}

async function rowOf(admin: Admin, table: string, cols: string, id: string) {
  const { data, error } = await admin.from(table).select(cols).eq('id', id).single()
  if (error || !data) throw new Error(`${table} ${id}: ${error?.message}`)
  return data as unknown as Record<string, unknown>
}

/** Every row a close or a bypass would change, plus the sitting's closed/cancelled audit count. */
async function stateOf(admin: Admin, f: Fixture) {
  const { count, error } = await admin
    .from('audit_events')
    .select('id', { count: 'exact', head: true })
    .eq('resource_id', f.sid)
    .in('event_type', ['exam_sitting.closed', 'exam_sitting.cancelled'])
  if (error) throw new Error(`audit ${f.sid}: ${error.message}`)
  const codeCols = 'consumed_at, consumed_session_id, voided_at, deleted_at'
  return {
    sitting: await rowOf(
      admin,
      'exam_sittings',
      'status, scheduled_at, closed_at, deleted_at',
      f.sid,
    ),
    entry: await rowOf(admin, 'exam_sitting_entries', 'deleted_at', f.entryId),
    code: await rowOf(admin, 'internal_exam_codes', codeCols, f.codeId),
    waitCode: await rowOf(admin, 'internal_exam_codes', codeCols, f.waitCodeId),
    session: await rowOf(
      admin,
      'quiz_sessions',
      'ended_at, voided_at, deleted_at, started_at, time_limit_seconds, extra_seconds',
      f.sessionId,
    ),
    endAudits: count,
  }
}

test.describe('Red Team: sitting close guard (RI, RJ, RK, RL, RM)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmont: SupabaseClient
  let cross: SupabaseClient
  let insB: SupabaseClient
  let insD: SupabaseClient
  let insBId: string
  let insDId: string
  let orgId: string
  let runners: string[] = []
  let waiterId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const contexts: BrowserContext[] = []

  async function insertCode(opts: {
    entryId: string
    studentId: string
    subjectId: string
    sessionId?: string
  }): Promise<string> {
    const { data, error } = await admin
      .from('internal_exam_codes')
      .insert({
        code: randomCode(),
        organization_id: orgId,
        issued_by: track.adminId,
        sitting_entry_id: opts.entryId,
        student_id: opts.studentId,
        subject_id: opts.subjectId,
        expires_at: isoIn(3_600_000),
        consumed_at: opts.sessionId ? isoIn(0) : null,
        consumed_session_id: opts.sessionId ?? null,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`code: ${error?.message}`)
    return data.id as string
  }

  async function openSitting(): Promise<{ sid: string; subjectId: string }> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const sid = await createSittingRpc(egmont, insDId)
    track.sittingIds.push(sid)
    const { error } = await egmont.rpc('start_exam_sitting', { p_sitting_id: sid })
    if (error) throw new Error(`start: ${error.message}`)
    return { sid, subjectId }
  }

  async function addPerson(sid: string, subjectId: string, userId: string): Promise<string> {
    const { error } = await egmont.rpc('add_exam_sitting_candidates', {
      p_sitting_id: sid,
      p_user_ids: [userId],
    })
    if (error) throw new Error(`candidate: ${error.message}`)
    return insertEntry(admin, { orgId, sittingId: sid, userId, subjectId })
  }

  async function runningSitting(runnerIndex = 0): Promise<Fixture> {
    const runnerId = runners[runnerIndex] as string
    const { sid, subjectId } = await openSitting()
    const entryId = await addPerson(sid, subjectId, runnerId)
    const waitEntryId = await addPerson(sid, subjectId, waiterId)
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: runnerId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [], e2e_marker: MARKER },
        total_questions: 0,
        time_limit_seconds: 3600,
        started_at: isoIn(-60_000),
      })
      .select('id')
      .single()
    if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
    const sessionId = s.data.id as string
    const codeId = await insertCode({ entryId, studentId: runnerId, subjectId, sessionId })
    const waitCodeId = await insertCode({ entryId: waitEntryId, studentId: waiterId, subjectId })
    return { sid, runnerId, waiterId, entryId, codeId, sessionId, waitEntryId, waitCodeId }
  }

  async function writeSession(id: string, patch: Record<string, unknown>) {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update(patch)
      .eq('id', id)
      .select('id')
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
  }

  function expectIntact(state: Awaited<ReturnType<typeof stateOf>>) {
    expect(state.sitting).toMatchObject({ status: 'open', closed_at: null, deleted_at: null })
    expect(state.session).toMatchObject({ ended_at: null, voided_at: null, deleted_at: null })
    expect(state.waitCode).toMatchObject({ consumed_at: null, voided_at: null, deleted_at: null })
    expect(state.endAudits).toBe(0)
  }

  async function signedInContext(browser: Browser, userId: string, creds: Creds) {
    const ctx = await browser.newContext({ storageState: undefined })
    contexts.push(ctx)
    await ctx.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(userId), url: BASE_URL },
    ])
    const page = await ctx.newPage()
    await signInViaForm(page, creds)
    await page.close()
    return ctx
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const x = await seedCrossOrgAdmin()
    expect(x.orgId).not.toBe(a.orgId)
    orgId = a.orgId
    track.adminId = a.adminUserId
    insBId = await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
    insDId = await upsertUser(admin, INS_D.email, INS_D.password, orgId, 'instructor')
    runners = []
    for (const r of RUNNERS) runners.push(await upsertUser(admin, r.email, r.password, orgId))
    waiterId = await upsertUser(admin, WAITER.email, WAITER.password, orgId)
    egmont = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    cross = await createAuthenticatedClient(x.email, x.password)
    insB = await createAuthenticatedClient(INS_B.email, INS_B.password)
    insD = await createAuthenticatedClient(INS_D.email, INS_D.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    for (const ctx of contexts.splice(0)) {
      try {
        await ctx.close()
      } catch (e) {
        errors.push(`context: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    try {
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('student_id', runners)
        .eq('config->>e2e_marker', MARKER)
        .is('deleted_at', null)
        .select('id')
      if (error) errors.push(`sessions: ${error.message}`)
      else if (data && data.length > 0) console.log(`cleanup sessions: ${data.length} row(s)`)
    } catch (e) {
      errors.push(`sessions: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('RI: staff direct writes cannot end a sitting or its running attempt', async () => {
    const f = await runningSitting(0)
    const before = await stateOf(admin, f)
    expectIntact(before)
    const visible = await egmont.from('exam_sittings').select('id').eq('id', f.sid)
    expect(visible.data).toEqual([{ id: f.sid }])

    const now = isoIn(0)
    const writes: [string, string, Record<string, unknown>][] = [
      ['exam_sittings', f.sid, { closed_at: now, closed_by: track.adminId }],
      ['exam_sittings', f.sid, { deleted_at: now, deleted_by: track.adminId }],
      ['exam_sittings', f.sid, { scheduled_at: isoIn(-DAY_MS) }],
      ['exam_sitting_entries', f.entryId, { deleted_at: now, deleted_by: track.adminId }],
      ['internal_exam_codes', f.codeId, { deleted_at: now }],
      ['quiz_sessions', f.sessionId, { deleted_at: now }],
      ['quiz_sessions', f.sessionId, { ended_at: now }],
    ]
    for (const [who, client] of [
      ['admin', egmont],
      ['invigilator', insD],
    ] as const) {
      for (const [table, id, patch] of writes) {
        const label = `${who} ${table} ${Object.keys(patch)}`
        const u = await client.from(table).update(patch).eq('id', id).select('id')
        if (u.error) expect(u.error.code, label).toBe('42501')
        else expect(u.data, label).toEqual([])
      }
    }
    expect(await stateOf(admin, f)).toEqual(before)
    expect(await close(insD, f.sid)).toBe('attempts_running')

    // CONTROL: the back-date, written by service role, ends a sitting under a running attempt.
    const c = await runningSitting(1)
    const bd = await admin
      .from('exam_sittings')
      .update({ scheduled_at: isoIn(-DAY_MS) })
      .eq('id', c.sid)
      .select('id')
    expect(bd.error).toBeNull()
    expect(bd.data).toHaveLength(1)
    const read = await insD.rpc('get_invigilation_sitting', { p_sitting_id: c.sid })
    expect(read.error).toBeNull()
    const after = await stateOf(admin, c)
    expect(after.sitting).toMatchObject({ status: 'closed', deleted_at: null })
    expect(after.session).toMatchObject({ ended_at: null, deleted_at: null })
    const audit = await admin
      .from('audit_events')
      .select('metadata')
      .eq('event_type', 'exam_sitting.closed')
      .eq('resource_id', c.sid)
    expect(audit.error).toBeNull()
    expect(audit.data).toEqual([
      { metadata: { automatic: true, attempts_running: 1, codes_voided: 1, absent_count: 1 } },
    ])
  })

  test('RJ: only staff of the sitting learn that an attempt is running', async () => {
    const f = await runningSitting(0)
    const before = await stateOf(admin, f)
    expectIntact(before)
    const runner = await createAuthenticatedClient(RUNNERS[0].email, RUNNERS[0].password)
    expect(await close(insB, f.sid), 'non-invigilator').toBe('sitting_not_found')
    expect(await close(cross, f.sid), 'cross-org admin').toBe('sitting_not_found')
    expect(await close(runner, f.sid), 'running student').toBe('not_staff')
    expect(await stateOf(admin, f)).toEqual(before)

    // CONTROL: the invigilator and the org admin get the token; the refusal changes nothing.
    expect(await close(insD, f.sid), 'invigilator').toBe('attempts_running')
    expect(await close(egmont, f.sid), 'org admin').toBe('attempts_running')
    expect(await stateOf(admin, f)).toEqual(before)
  })

  test('RK: the student cannot write a running attempt out of the running count', async () => {
    const f = await runningSitting(0)
    const before = await stateOf(admin, f)
    expectIntact(before)
    const runner = await createAuthenticatedClient(RUNNERS[0].email, RUNNERS[0].password)
    const own = await runner.from('quiz_sessions').select('id').eq('id', f.sessionId)
    expect(own.data).toEqual([{ id: f.sessionId }])

    for (const patch of [
      { deleted_at: isoIn(0) },
      { ended_at: isoIn(0) },
      { voided_at: isoIn(0) },
      { started_at: isoIn(-DAY_MS) },
      { time_limit_seconds: 1 },
      { mode: 'quick_quiz' },
    ]) {
      const u = await runner.from('quiz_sessions').update(patch).eq('id', f.sessionId).select('id')
      if (u.error) expect(u.error.code, JSON.stringify(patch)).toBe('42501')
      else expect(u.data, JSON.stringify(patch)).toEqual([])
    }
    const saved = await runner.rpc('save_quiz_for_later', {
      p_session_id: f.sessionId,
      p_device_id: crypto.randomUUID(),
    })
    expect(saved.error?.message).toBe('unsupported_session_mode')
    expect((await stateOf(admin, f)).session).toEqual(before.session)
    expect(await close(insD, f.sid)).toBe('attempts_running')

    // CONTROL: the same deleted_at, written by service role, empties the count.
    await writeSession(f.sessionId, { deleted_at: isoIn(0) })
    expect(await close(insD, f.sid)).toBe('closed')
  })

  test('RL: no sibling admin RPC takes a running attempt out of its open sitting', async () => {
    const f = await runningSitting(0)
    const before = await stateOf(admin, f)
    expectIntact(before)
    const calls = (sid: string, entryId: string, userId: string, codeId: string) =>
      [
        ['void_sitting_code', { p_sitting_id: sid, p_code_id: codeId, p_reason: MARKER }],
        ['remove_exam_sitting_entries', { p_sitting_id: sid, p_entry_ids: [entryId] }],
        ['remove_exam_sitting_candidates', { p_sitting_id: sid, p_user_ids: [userId] }],
        ['cancel_exam_sitting', { p_sitting_id: sid }],
      ] as const
    const refusals = [
      'code_in_use',
      'entry_has_attempt',
      'candidate_has_attempt',
      'sitting_has_attempts',
    ]
    const got: (string | null)[] = []
    for (const [fn, args] of calls(f.sid, f.entryId, f.runnerId, f.codeId)) {
      got.push((await egmont.rpc(fn, args)).error?.message ?? null)
    }
    expect(got).toEqual(refusals)
    for (const [at, token] of [
      [isoIn(DAY_MS), 'sitting_not_editable'],
      [isoIn(-DAY_MS), 'scheduled_in_past'],
    ]) {
      const u = await egmont.rpc('update_exam_sitting', { p_sitting_id: f.sid, p_scheduled_at: at })
      expect(u.error?.message).toBe(token)
    }
    expect(await stateOf(admin, f)).toEqual(before)
    expect(await close(egmont, f.sid)).toBe('attempts_running')

    // CONTROL: without an attempt the same calls succeed.
    const { sid, subjectId } = await openSitting()
    const entryId = await addPerson(sid, subjectId, waiterId)
    const codeId = await insertCode({ entryId, studentId: waiterId, subjectId })
    const results: unknown[] = []
    for (const [fn, args] of calls(sid, entryId, waiterId, codeId)) {
      const res = await egmont.rpc(fn, args)
      expect(res.error, fn).toBeNull()
      results.push(res.data)
    }
    expect(results).toEqual([
      [{ code_id: codeId }],
      [{ removed: 1, codes_voided: 0 }],
      [{ removed: 1, entries_removed: 0, codes_voided: 0 }],
      [{ codes_voided: 0, notify_code_ids: [] }],
    ])
    expect(await rowOf(admin, 'exam_sittings', 'status', sid)).toEqual({ status: 'cancelled' })
    const scheduled = await createSittingRpc(egmont, insDId)
    track.sittingIds.push(scheduled)
    const to = isoIn(DAY_MS)
    const moved = await egmont.rpc('update_exam_sitting', {
      p_sitting_id: scheduled,
      p_scheduled_at: to,
    })
    expect(moved.error).toBeNull()
    expect(moved.data).toHaveLength(1)
    expect(moved.data?.[0]).toMatchObject({
      changed: true,
      codes_restamped: 0,
      notify_code_ids: [],
      old_mode: 'remote',
      new_mode: 'remote',
    })
    expect(Date.parse(moved.data?.[0]?.new_scheduled_at)).toBe(Date.parse(to))
    expect(Date.parse(moved.data?.[0]?.old_scheduled_at)).toBeLessThan(Date.parse(to))
  })

  test('RM: replayed close actions are refused while an attempt runs', async ({ browser }) => {
    const targets = [await runningSitting(0), await runningSitting(1)] as const
    const before = [await stateOf(admin, targets[0]), await stateOf(admin, targets[1])]
    for (const s of before) expectIntact(s)

    const adminCtx = await signedInContext(browser, track.adminId, {
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
    })
    const capture = async (base: string) => {
      const { sid } = await openSitting()
      const url = `${BASE_URL}${base}/${sid}`
      const page = await adminCtx.newPage()
      const watch = watchServerActions(page)
      await page.goto(url)
      await page.getByRole('button', { name: 'Close sitting' }).click()
      const dialog = page.getByRole('alertdialog')
      await dialog.getByRole('button', { name: 'Close sitting' }).click()
      await expect(dialog).toHaveCount(0, { timeout: 15_000 })
      await page.close()
      const headers = watch.headers()
      const id = headers?.['next-action']
      if (!headers || !id) throw new Error(`no action captured on ${base}`)
      expect(await rowOf(admin, 'exam_sittings', 'status', sid)).toEqual({ status: 'closed' })
      return { url, headers, id }
    }
    const invigilation = await capture('/app/invigilation')
    const adminAction = await capture('/app/admin/internal-exams/sittings')
    expect(adminAction.id).not.toBe(invigilation.id)

    const replay = (ctx: BrowserContext, action: typeof invigilation, sittingId: string) =>
      postServerAction(ctx.request, { ...action, origin: BASE_URL, arg: { sittingId } })

    const dCtx = await signedInContext(browser, insDId, INS_D)
    const bCtx = await signedInContext(browser, insBId, INS_B)
    const studentCtx = await signedInContext(browser, waiterId, WAITER)

    const own: [string, BrowserContext, typeof invigilation, string][] = [
      ['invigilator', dCtx, invigilation, targets[0].sid],
      ['admin invigilation', adminCtx, invigilation, targets[0].sid],
      ['admin sittings', adminCtx, adminAction, targets[1].sid],
    ]
    for (const [who, ctx, action, sid] of own) {
      const body = await replay(ctx, action, sid)
      expect(body, who).toContain('"success":false')
      expect(body, who).toContain(RUNNING_TEXT)
    }
    const outsiders: [string, BrowserContext, typeof invigilation][] = [
      ['instructor B', bCtx, invigilation],
      ['instructor B on the admin action', bCtx, adminAction],
      ['invigilator on the admin action', dCtx, adminAction],
      ['student', studentCtx, invigilation],
      ['student on the admin action', studentCtx, adminAction],
    ]
    for (const [who, ctx, action] of outsiders) {
      const body = await replay(ctx, action, targets[0].sid)
      expect(body, who).not.toContain('"success":true')
      expect(body, who).not.toContain(RUNNING_TEXT)
    }
    expect([await stateOf(admin, targets[0]), await stateOf(admin, targets[1])]).toEqual(before)

    // CONTROL: the same replays close the sittings once the attempts ended.
    for (const t of targets) await writeSession(t.sessionId, { ended_at: isoIn(0) })
    const closedBody = '"success":true,"codesVoided":1,"absentCount":1'
    expect(await replay(dCtx, invigilation, targets[0].sid)).toContain(closedBody)
    expect(await replay(adminCtx, adminAction, targets[1].sid)).toContain(closedBody)
    for (const t of targets) {
      const s = await stateOf(admin, t)
      expect(s.sitting).toMatchObject({ status: 'closed' })
      expect(s.waitCode.voided_at).not.toBeNull()
      expect(s.endAudits).toBe(1)
    }
  })
})
