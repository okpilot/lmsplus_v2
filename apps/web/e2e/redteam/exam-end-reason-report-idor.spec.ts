/**
 * Red Team Spec: internal-exam report end-reason notice IDOR (Vector PZ, #1778)
 *
 * PZ: a same-org peer student loading `/app/internal-exam/report?session=<owner session>` is
 * redirected to the reports tab; the page carries neither the misconduct label nor the
 * invigilator's typed reason. A direct PostgREST read of the owner's `end_reason_text` returns 0 rows.
 * CONTROL: the owner loads the same URL and sees "Ended by invigilator" plus the typed reason;
 * the owner's PostgREST read returns the text.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; end text carries MARKER. afterEach soft-deletes
 * sessions, then cleanupSittingFixtures (code-style.md "Dependent cleanup steps").
 */

import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { randomCode } from '../helpers/code-gen'
import { ensureConsentRecords, getAdminClient } from '../helpers/supabase'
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
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const BASE_URL = 'http://localhost:3000'
const MARKER = E2E_REDTEAM_NOTE_MARKER
const USER = 'redteam-endnotice'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const OWNER = { email: `${USER}-o@lmsplus.local`, password: `${USER}-o-2026!` }
const PEER = { email: `${USER}-p@lmsplus.local`, password: `${USER}-p-2026!` }

async function signedInContext(
  browser: Browser,
  user: { id: string; email: string; password: string },
): Promise<BrowserContext> {
  const ctx = await browser.newContext({ storageState: undefined })
  await ctx.addCookies([
    { name: CONSENT_COOKIE, value: buildConsentCookieValue(user.id), url: BASE_URL },
  ])
  const page = await ctx.newPage()
  await page.goto('/')
  await page.getByLabel('Email address').fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill(user.password)
  await Promise.all([
    page.waitForURL(/\/(app\/dashboard|consent)(?:\?.*)?$/, { timeout: 15_000 }),
    page.getByRole('button', { name: 'Sign in' }).click(),
  ])
  await page.close()
  return ctx
}

async function loadReport(ctx: BrowserContext, sessionId: string) {
  const page = await ctx.newPage()
  await page.goto(`/app/internal-exam/report?session=${sessionId}`)
  // biome-ignore lint/suspicious/noPlaywrightNetworkidle: place from before R-TEST-06, it proves that nothing happens (#2282)
  await page.waitForLoadState('networkidle')
  const result = { url: page.url(), html: await page.content() }
  await page.close()
  return result
}

test.describe('Red Team: internal-exam report end-reason notice IDOR (PZ)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let egmontAdminId: string
  let orgId: string
  let ins: SupabaseClient
  let insId: string
  let ownerId: string
  let peerId: string
  let owner: SupabaseClient
  let peer: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  /** Open sitting invigilated by INS holding OWNER's running internal-exam attempt. */
  async function runningAttempt(): Promise<string> {
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    const started = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(started.error).toBeNull()
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const cand = await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgId, sitting_id: sid, user_id: ownerId })
    if (cand.error && cand.error.code !== '23505')
      throw new Error(`candidate: ${cand.error.message}`)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: ownerId, subjectId })
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: ownerId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [] },
        total_questions: 0,
        time_limit_seconds: 600,
        started_at: new Date(Date.now() - 120_000).toISOString(),
      })
      .select('id')
      .single()
    if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
    const sessionId = s.data.id as string
    sessionIds.push(sessionId)
    const c = await admin.from('internal_exam_codes').insert({
      code: randomCode(),
      organization_id: orgId,
      issued_by: egmontAdminId,
      sitting_entry_id: eid,
      student_id: ownerId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    return sessionId
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    ownerId = await upsertUser(admin, OWNER.email, OWNER.password, orgId)
    peerId = await upsertUser(admin, PEER.email, PEER.password, orgId)
    await ensureConsentRecords(admin, ownerId)
    await ensureConsentRecords(admin, peerId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    owner = await createAuthenticatedClient(OWNER.email, OWNER.password)
    peer = await createAuthenticatedClient(PEER.email, PEER.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const sess = sessionIds.splice(0)
    try {
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', sess)
        .is('deleted_at', null)
        .select('id')
      if (error) throw new Error(`sessions: ${error.message}`)
      if ((data?.length ?? 0) > 0) console.log(`[PZ] soft-deleted ${data?.length} sessions`)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  test('PZ: peer student cannot read the owner report end-reason notice', async ({ browser }) => {
    const sessionId = await runningAttempt()
    const secret = `${MARKER} pz-${randomCode()}`
    const ended = await ins.rpc('end_internal_attempt', {
      p_session_id: sessionId,
      p_reason: 'misconduct',
      p_text: secret,
    })
    expect(ended.error).toBeNull()
    const row = await admin
      .from('quiz_sessions')
      .select('end_reason, end_actor, end_reason_text, ended_at')
      .eq('id', sessionId)
      .single()
    expect(row.error).toBeNull()
    expect(row.data).toMatchObject({
      end_reason: 'misconduct',
      end_actor: 'invigilator',
      end_reason_text: secret,
    })
    expect(row.data?.ended_at).not.toBeNull()

    // CONTROL: the owner's report renders the label and the typed reason.
    const ownerCtx = await signedInContext(browser, { id: ownerId, ...OWNER })
    try {
      const mine = await loadReport(ownerCtx, sessionId)
      expect(mine.url).toContain(`/app/internal-exam/report?session=${sessionId}`)
      expect(mine.html).toContain('Ended by invigilator')
      expect(mine.html).toContain(secret)
    } finally {
      await ownerCtx.close()
    }
    const ownRead = await owner.from('quiz_sessions').select('end_reason_text').eq('id', sessionId)
    expect(ownRead.error).toBeNull()
    expect(ownRead.data).toEqual([{ end_reason_text: secret }])

    // ATTACK: same-org peer student, same URL.
    const peerCtx = await signedInContext(browser, { id: peerId, ...PEER })
    try {
      const theirs = await loadReport(peerCtx, sessionId)
      expect(theirs.url).toMatch(/\/app\/internal-exam\?tab=reports$/)
      expect(theirs.html).not.toContain(secret)
      expect(theirs.html).not.toContain('Ended by invigilator')
    } finally {
      await peerCtx.close()
    }
    const peerRead = await peer.from('quiz_sessions').select('end_reason_text').eq('id', sessionId)
    expect(peerRead.error).toBeNull()
    expect(peerRead.data).toEqual([])
  })
})
