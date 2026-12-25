// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: list_invigilation_report_extensions scope (Vector QQ, #1951)
 *
 * QQ (idor): two finished attempts A and B, each in its own sitting invigilated by INS; A carries a
 * real extension (extend_internal_attempt while running, then ended). Callers on A: owning student
 * → not_staff; same-org non-invigilator instructor and cross-org admin → sitting_not_found; INS
 * after reassignment away → sitting_not_found. Running attempt with an extension: INS and org admin
 * → sitting_not_found. B (no extension) read by INS → [] (no cross-session rows).
 * CONTROL: INS and org admin read A's row (reason, granter name); the new invigilator reads it
 * after reassignment; the running attempt's row appears once ended.
 *
 * Hermetic: sittings/subjects carry the sitting E2E prefixes; reasons carry MARKER; afterEach
 * soft-deletes sessions, then cleanupSittingFixtures.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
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
import { E2E_REDTEAM_NOTE_MARKER } from './helpers/seed-markers'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>
type Row = Record<string, unknown>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const FN = 'list_invigilation_report_extensions'
const USER = 'redteam-invext'
const cred = (tag: string) => ({
  email: `${USER}-${tag}@lmsplus.local`,
  password: `${USER}-${tag}-2026!`,
})
const INS = cred('i')
const INS2 = cred('i2')
const STU = cred('s')
const STU2 = cred('s2')
const STU3 = cred('s3')

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Asserts every documented column of one extension row. */
function expectRow(row: Row | undefined, want: { reason: string; name: string }, who: string) {
  expect(row, who).toBeDefined()
  expect(row?.id, who).toMatch(UUID_RE)
  expect(row?.added_seconds, who).toBe(300)
  expect(row?.reason, who).toBe(want.reason)
  expect(row?.granted_by_name, who).toBe(want.name)
  expect(Number.isNaN(Date.parse(String(row?.created_at))), who).toBe(false)
}

async function read(client: SupabaseClient, sessionId: string) {
  const { data, error } = await client.rpc(FN, { p_session_id: sessionId })
  if (data !== null) expect(Array.isArray(data)).toBe(true)
  return { data: data as Row[] | null, err: error ? error.message : null }
}

test.describe('Red Team: invigilation report extensions scope (QQ)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let crossAdmin: SupabaseClient
  let orgId: string
  let ins: SupabaseClient
  let ins2: SupabaseClient
  let stu: SupabaseClient
  let insId: string
  let ins2Id: string
  const stuIds: string[] = []
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  /** Running internal_exam attempt by studentId in a fresh sitting invigilated by INS. */
  async function attempt(studentId: string) {
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    const { error: startErr } = await egmontAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
    expect(startErr).toBeNull()
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: studentId, subjectId })
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [], e2e_marker: MARKER },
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
      issued_by: track.adminId,
      sitting_entry_id: eid,
      student_id: studentId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    return { sessionId, sittingId: sid }
  }

  async function extend(sessionId: string, reason: string) {
    const { error } = await ins.rpc('extend_internal_attempt', {
      p_session_id: sessionId,
      p_seconds: 300,
      p_reason: reason,
    })
    expect(error).toBeNull()
  }

  async function end(sessionId: string) {
    const r = await admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', sessionId)
      .select('id')
    expect(r.error).toBeNull()
    expect(r.data).toHaveLength(1)
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    track.adminId = a.adminUserId
    const x = await seedCrossOrgAdmin()
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    ins2Id = await upsertUser(admin, INS2.email, INS2.password, orgId, 'instructor')
    for (const s of [STU, STU2, STU3]) {
      stuIds.push(await upsertUser(admin, s.email, s.password, orgId))
    }
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    crossAdmin = await createAuthenticatedClient(x.email, x.password)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    ins2 = await createAuthenticatedClient(INS2.email, INS2.password)
    stu = await createAuthenticatedClient(STU.email, STU.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const sess = sessionIds.splice(0)
    try {
      const { error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', sess)
        .is('deleted_at', null)
        .select('id')
      if (error) errors.push(`sessions: ${error.message}`)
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

  test('QQ: only the current invigilator or org admin reads an ended attempt extensions', async () => {
    const reasonA = `${MARKER} ext-A`
    const reasonR = `${MARKER} ext-R`
    const insRow = await admin.from('users').select('full_name').eq('id', insId).single()
    expect(insRow.error).toBeNull()
    const insName = insRow.data?.full_name as string
    expect(insName).toBeTruthy()
    const A = await attempt(stuIds[0] as string)
    await extend(A.sessionId, reasonA)
    const R = await attempt(stuIds[1] as string)
    await extend(R.sessionId, reasonR)
    const B = await attempt(stuIds[2] as string)
    await end(A.sessionId)
    await end(B.sessionId)

    // CONTROL: invigilator and org admin read A's extension.
    for (const [who, client] of [
      ['invigilator', ins],
      ['org admin', egmontAdmin],
    ] as const) {
      const r = await read(client, A.sessionId)
      expect(r.err, who).toBeNull()
      expect(r.data, who).toHaveLength(1)
      expectRow((r.data as Row[])[0], { reason: reasonA, name: insName }, who)
    }

    // No cross-session rows: B has no extension.
    const b = await read(ins, B.sessionId)
    expect(b.err).toBeNull()
    expect(b.data).toEqual([])

    const refusals: [string, SupabaseClient, string][] = [
      ['owner', stu, 'not_staff'],
      ['foreign instructor', ins2, 'sitting_not_found'],
      ['cross-org admin', crossAdmin, 'sitting_not_found'],
    ]
    for (const [who, client, token] of refusals) {
      const r = await read(client, A.sessionId)
      expect(r.err, who).toBe(token)
      expect(r.data, who).toBeNull()
    }

    // Running attempt with an extension: refused to invigilator and admin.
    for (const [who, client] of [
      ['invigilator', ins],
      ['org admin', egmontAdmin],
    ] as const) {
      const r = await read(client, R.sessionId)
      expect(r.err, `running ${who}`).toBe('sitting_not_found')
      expect(r.data, `running ${who}`).toBeNull()
    }
    // CONTROL: once ended, the running attempt's extension appears.
    await end(R.sessionId)
    const rEnded = await read(ins, R.sessionId)
    expect(rEnded.err).toBeNull()
    expect(rEnded.data).toHaveLength(1)
    expectRow((rEnded.data as Row[])[0], { reason: reasonR, name: insName }, 'ended R')

    // Reassignment away revokes INS; the new invigilator reads.
    const re = await admin
      .from('exam_sittings')
      .update({ invigilator_id: ins2Id })
      .eq('id', A.sittingId)
      .select('id')
    expect(re.error).toBeNull()
    expect(re.data).toHaveLength(1)
    const away = await read(ins, A.sessionId)
    expect(away.err).toBe('sitting_not_found')
    expect(away.data).toBeNull()
    const now = await read(ins2, A.sessionId)
    expect(now.err).toBeNull()
    expect(now.data).toHaveLength(1)
    expectRow((now.data as Row[])[0], { reason: reasonA, name: insName }, 'new invigilator')
  })
})
