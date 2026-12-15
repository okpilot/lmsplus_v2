/**
 * Red Team Spec: list_invigilation_roster admin-only email and access code (Vector QB, #1916)
 *
 * QB-1: instructor I invigilates a sitting with three entries for student S: a live code, a voided
 * code, an expired unconsumed code. Expected: I gets email = NULL on every row, the live code on the
 * live row, code = NULL on the voided and expired rows; code_expires_at / code_emailed_at stay
 * populated. CONTROL: the org admin reads the same sitting and gets S's email on every row and the
 * live code on the live row; voided and expired codes stay NULL.
 *
 * QB-2: admin A2 invigilates a sitting; A2 is demoted to instructor mid-session (live JWT).
 * Expected: after demotion A2 still reads the roster (invigilator): email NULL, the live code visible.
 * CONTROL: before demotion A2 gets the email and the live code.
 *
 * Hermetic: sittings/subjects carry the sitting E2E prefixes; afterEach restores A2's role and
 * soft-deletes codes, entries, sittings and subjects (cleanupSittingFixtures).
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomCode } from '../helpers/code-gen'
import { getAdminClient } from '../helpers/supabase'
import { skipNearUtcRollover } from '../helpers/utc-rollover'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  insertEntry,
  insertMarkedSubject,
  insertSittingRow,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>
type Row = Record<string, unknown>

const MARKER = 'redteam-roster-details'
const INS = { email: `${MARKER}-ins@lmsplus.local`, password: `${MARKER}-ins-2026!` }
const A2 = { email: `${MARKER}-a2@lmsplus.local`, password: `${MARKER}-a2-2026!` }
const STU = { email: `${MARKER}-stu@lmsplus.local`, password: `${MARKER}-stu-2026!` }
const HOUR = 3_600_000

async function roster(client: SupabaseClient, sittingId: string, label: string): Promise<Row[]> {
  const { data, error } = await client.rpc('list_invigilation_roster', {
    p_sitting_id: sittingId,
    p_limit: 50,
    p_offset: 0,
  })
  expect(error?.message ?? null, `${label} roster`).toBeNull()
  expect(Array.isArray(data), `${label} roster: array`).toBe(true)
  return data as Row[]
}

function byEntry(rows: Row[], entryId: string, label: string): Row {
  const r = rows.find((x) => x.entry_id === entryId)
  expect(r, `${label} row ${entryId}`).toBeDefined()
  return r as Row
}

test.describe('Red Team: roster email is admin-only; the code goes to the invigilator (QB)', () => {
  let admin: Admin
  let orgId: string
  let egmontAdmin: SupabaseClient
  let ins: SupabaseClient
  let insId: string
  let a2Id: string
  let stuId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    track.adminId = a.adminUserId
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    a2Id = await upsertUser(admin, A2.email, A2.password, orgId, 'admin')
    stuId = await upsertUser(admin, STU.email, STU.password, orgId, 'student')
    ins = await createAuthenticatedClient(INS.email, INS.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      const { data: restored, error: restoreErr } = await admin
        .from('users')
        .update({ role: 'admin' })
        .eq('id', a2Id)
        .select('id')
      if (restoreErr) errors.push(`restore A2 role: ${restoreErr.message}`)
      else if (restored?.length !== 1) errors.push('restore A2 role: no row updated')
    } catch (e) {
      errors.push(`restore A2 role: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  async function entryWithCode(
    sittingId: string,
    code: { value: string; expiresInMs: number; voided?: boolean },
  ): Promise<string> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const entryId = await insertEntry(admin, { orgId, sittingId, userId: stuId, subjectId })
    const now = Date.now()
    const { error } = await admin.from('internal_exam_codes').insert({
      code: code.value,
      organization_id: orgId,
      issued_by: track.adminId,
      sitting_entry_id: entryId,
      student_id: stuId,
      subject_id: subjectId,
      issued_at: new Date(now - 2 * HOUR).toISOString(),
      expires_at: new Date(now + code.expiresInMs).toISOString(),
      emailed_at: new Date(now - HOUR).toISOString(),
      ...(code.voided
        ? {
            voided_at: new Date(now - HOUR / 2).toISOString(),
            voided_by: track.adminId,
            void_reason: MARKER,
          }
        : {}),
    })
    if (error) throw new Error(`internal_exam_codes: ${error.message}`)
    return entryId
  }

  test('QB-1: an invigilating instructor receives the live code but never the email; the admin gets both', async () => {
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    const live = randomCode()
    const liveId = await entryWithCode(sid, { value: live, expiresInMs: HOUR })
    const voidedId = await entryWithCode(sid, {
      value: randomCode(),
      expiresInMs: HOUR,
      voided: true,
    })
    const expiredId = await entryWithCode(sid, { value: randomCode(), expiresInMs: -HOUR })

    // CONTROL: the admin reads the email on every row and the live code only.
    const aRows = await roster(egmontAdmin, sid, 'admin')
    expect(aRows, 'admin rows').toHaveLength(3)
    for (const r of aRows) expect(r.email, 'admin email').toBe(STU.email)
    expect(byEntry(aRows, liveId, 'admin').code, 'admin live code').toBe(live)
    expect(byEntry(aRows, voidedId, 'admin').code, 'admin voided code').toBeNull()
    expect(byEntry(aRows, expiredId, 'admin').code, 'admin expired code').toBeNull()

    const iRows = await roster(ins, sid, 'instructor')
    expect(iRows, 'instructor rows').toHaveLength(3)
    expect(byEntry(iRows, liveId, 'instructor').code, 'instructor live code').toBe(live)
    expect(byEntry(iRows, voidedId, 'instructor').code, 'instructor voided code').toBeNull()
    expect(byEntry(iRows, expiredId, 'instructor').code, 'instructor expired code').toBeNull()
    for (const r of iRows) {
      expect(r.email, 'instructor email').toBeNull()
      expect(typeof r.code_expires_at, 'instructor code_expires_at').toBe('string')
      expect(typeof r.code_emailed_at, 'instructor code_emailed_at').toBe('string')
    }
    expect(JSON.stringify(iRows), 'instructor payload').not.toContain(STU.email)
  })

  test('QB-2: an admin demoted to instructor mid-session loses the email and keeps the live code', async () => {
    skipNearUtcRollover()
    const sid = await insertSittingRow(admin, { orgId, adminId: a2Id, scheduledAt: new Date() })
    track.sittingIds.push(sid)
    const live = randomCode()
    const liveId = await entryWithCode(sid, { value: live, expiresInMs: HOUR })
    const a2 = await createAuthenticatedClient(A2.email, A2.password)

    // CONTROL: as admin, A2 gets the email and the live code.
    const before = byEntry(await roster(a2, sid, 'A2 admin'), liveId, 'A2 admin')
    expect(before.email, 'A2 admin email').toBe(STU.email)
    expect(before.code, 'A2 admin code').toBe(live)

    const { data: demoted, error } = await admin
      .from('users')
      .update({ role: 'instructor' })
      .eq('id', a2Id)
      .select('id')
    if (error || !demoted?.length) throw new Error(`demote A2: ${error?.message ?? '0 rows'}`)

    const after = byEntry(await roster(a2, sid, 'A2 demoted'), liveId, 'A2 demoted')
    expect(after.email, 'A2 demoted email').toBeNull()
    expect(after.code, 'A2 demoted code').toBe(live)
    expect(typeof after.code_expires_at, 'A2 demoted code_expires_at').toBe('string')
  })
})
