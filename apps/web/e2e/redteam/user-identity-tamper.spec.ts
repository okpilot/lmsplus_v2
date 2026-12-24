/**
 * Red Team Spec: tampering with name, date of birth and their change records (TA, TB, TC, #2319)
 *
 * TA (mass-assignment): student S writes date_of_birth_confirmed_at, writes the row of another
 *     student V, and changes the own date of birth during a live internal exam. Expected: refused,
 *     stored values unchanged. CONTROL: the own date write lands and stamps before and after the exam.
 * TB (privilege-escalation): S, an instructor, a cross-org admin and an anon client call
 *     set_user_identity for V. Expected: refused, V unchanged. CONTROL: the admin of the
 *     organisation writes V, which clears the confirmation and records both changes.
 * TC (rls-bypass): S, an instructor and a cross-org admin read the change records of V; V and the
 *     admin insert, edit and delete them. Expected: no row, 42501. CONTROL: V and the admin read them.
 *
 * Hermetic: throwaway users, identities reset in beforeEach; afterEach soft-deletes the marked
 * sessions and the change records of S and V.
 */

import { expect, test } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

const MARKER = 'redteam-identity-tamper'
const cred = (tag: string) => ({
  email: `${MARKER}-${tag}@lmsplus.local`,
  password: `${MARKER}-${tag}-2026!`,
})
const STU = cred('stu')
const VICTIM = cred('victim')
const INS = cred('ins')
const STAMP = '2026-02-03T04:05:06.000Z'
const DENIED = '42501'

function anonClient(): SupabaseClient {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!key) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321', key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

test.describe('Red Team: name and date of birth tampering (TA, TB, TC)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let orgId: string
  let adminId: string
  let stuId: string
  let victimId: string
  let stu: SupabaseClient
  let victim: SupabaseClient
  let ins: SupabaseClient
  let orgAdmin: SupabaseClient
  let crossAdmin: SupabaseClient

  async function identityOf(id: string) {
    const { data, error } = await admin
      .from('users')
      .select('full_name, date_of_birth, date_of_birth_confirmed_at')
      .eq('id', id)
      .single()
    if (error) throw new Error(`users ${id}: ${error.message}`)
    return data
  }

  async function changesOf(id: string) {
    const { data, error } = await admin
      .from('user_identity_changes')
      .select('field, old_value, new_value, changed_by')
      .eq('user_id', id)
      .is('deleted_at', null)
      .order('field')
    if (error) throw new Error(`changes ${id}: ${error.message}`)
    return data
  }

  async function clearChanges(): Promise<void> {
    const { error } = await admin
      .from('user_identity_changes')
      .update({ deleted_at: new Date().toISOString() })
      .in('user_id', [stuId, victimId])
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`clear changes: ${error.message}`)
  }

  async function closeSessions(): Promise<void> {
    const { error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('student_id', stuId)
      .is('ended_at', null)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`close sessions: ${error.message}`)
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const cross = await seedCrossOrgAdmin()
    orgId = a.orgId
    adminId = a.adminUserId
    stuId = await upsertUser(admin, STU.email, STU.password, orgId)
    victimId = await upsertUser(admin, VICTIM.email, VICTIM.password, orgId)
    await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    stu = await createAuthenticatedClient(STU.email, STU.password)
    victim = await createAuthenticatedClient(VICTIM.email, VICTIM.password)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    orgAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    crossAdmin = await createAuthenticatedClient(cross.email, cross.password)
  })

  test.beforeEach(async () => {
    await closeSessions()
    await clearChanges()
    for (const [id, name, date] of [
      [stuId, 'Tamper Student', '1991-02-03'],
      [victimId, 'Tamper Victim', '1985-06-07'],
    ] as const) {
      const { data, error } = await admin
        .from('users')
        .update({ full_name: name, date_of_birth: date, date_of_birth_confirmed_at: STAMP })
        .eq('id', id)
        .select('id')
      if (error || data.length !== 1)
        throw new Error(`reset ${name}: ${error?.message ?? '0 rows'}`)
    }
  })

  test.afterEach(async () => {
    const results = await Promise.allSettled([closeSessions(), clearChanges()])
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))
    if (failed.length > 0) throw new Error(`afterEach: ${failed.join('; ')}`)
  })

  test('TA: a student cannot forge the confirmation, write another row or swap the date in an exam', async () => {
    const setOwnDate = (date: string) =>
      stu.from('users').update({ date_of_birth: date }).eq('id', stuId).select('date_of_birth')

    // CONTROL: the own date write lands, stamps now and records one change by the student.
    const before = Date.now()
    expect((await setOwnDate('1991-02-04')).data).toEqual([{ date_of_birth: '1991-02-04' }])
    const own = await identityOf(stuId)
    // One minute for clock skew between the host and the database container.
    expect(Date.parse(own.date_of_birth_confirmed_at)).toBeGreaterThan(before - 60_000)
    expect(await changesOf(stuId)).toEqual([
      {
        field: 'date_of_birth',
        old_value: '1991-02-03',
        new_value: '1991-02-04',
        changed_by: stuId,
      },
    ])

    for (const values of [
      { date_of_birth_confirmed_at: '2020-01-01T00:00:00Z' },
      { date_of_birth: '1991-02-05', date_of_birth_confirmed_at: '2020-01-01T00:00:00Z' },
    ]) {
      const forged = await stu.from('users').update(values).eq('id', stuId).select('id')
      expect(forged.error?.code, JSON.stringify(values)).toBe(DENIED)
    }
    expect(await identityOf(stuId)).toEqual(own)

    const victimBefore = await identityOf(victimId)
    const foreign = await stu
      .from('users')
      .update({ full_name: 'Hijacked', date_of_birth: '1970-01-01' })
      .eq('id', victimId)
      .select('id')
    expect(foreign.data ?? []).toEqual([])
    expect(await identityOf(victimId)).toEqual(victimBefore)

    const exam = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: stuId,
        mode: 'internal_exam',
        config: { question_ids: [crypto.randomUUID()], pass_mark: 75, e2e_marker: MARKER },
        total_questions: 1,
        time_limit_seconds: 3600,
      })
      .select('id')
      .single()
    expect(exam.error).toBeNull()
    const during = await setOwnDate('1999-09-09')
    expect(during.error?.message).toContain('live_exam_in_progress')
    expect(await identityOf(stuId)).toEqual(own)

    // CONTROL: the same write lands when the exam does not run.
    await closeSessions()
    expect((await setOwnDate('1999-09-09')).data).toEqual([{ date_of_birth: '1999-09-09' }])
  })

  test('TB: only an admin of the organisation writes an identity through set_user_identity', async () => {
    const attack = {
      p_user_id: victimId,
      p_full_name: 'Hijacked',
      p_date_of_birth: '1970-01-01',
    }
    const before = await identityOf(victimId)
    for (const [who, client, refusal] of [
      ['student', stu, 'not_admin'],
      ['instructor', ins, 'not_admin'],
      ['cross-org admin', crossAdmin, 'user_not_found'],
      ['anon', anonClient(), 'permission denied for function set_user_identity'],
    ] as const) {
      const { error } = await client.rpc('set_user_identity', attack)
      expect(error?.message ?? 'no error', who).toBe(refusal)
      expect(await identityOf(victimId), who).toEqual(before)
    }
    const hidden = await stu.schema('private').rpc('set_user_identity', attack)
    expect(hidden.error?.code, 'private schema').toBe('PGRST106')
    expect(await changesOf(victimId)).toEqual([])

    // CONTROL: the admin of the organisation writes both values.
    const { error } = await orgAdmin.rpc('set_user_identity', {
      p_user_id: victimId,
      p_full_name: 'Tamper Corrected',
      p_date_of_birth: '1985-06-08',
    })
    expect(error).toBeNull()
    expect(await identityOf(victimId)).toEqual({
      full_name: 'Tamper Corrected',
      date_of_birth: '1985-06-08',
      date_of_birth_confirmed_at: null,
    })
    expect(await changesOf(victimId)).toEqual([
      {
        field: 'date_of_birth',
        old_value: '1985-06-07',
        new_value: '1985-06-08',
        changed_by: adminId,
      },
      {
        field: 'full_name',
        old_value: 'Tamper Victim',
        new_value: 'Tamper Corrected',
        changed_by: adminId,
      },
    ])
  })

  test('TC: change records reach only the person and the admin, and no client changes them', async () => {
    const seeded = await victim
      .from('users')
      .update({ full_name: 'Tamper Renamed' })
      .eq('id', victimId)
      .select('id')
    expect(seeded.data).toEqual([{ id: victimId }])
    const read = (client: SupabaseClient) =>
      client
        .from('user_identity_changes')
        .select('id, old_value, new_value')
        .eq('user_id', victimId)
        .is('deleted_at', null)

    // CONTROL: the person and the admin of the organisation read the record.
    const row = { id: expect.any(String), old_value: 'Tamper Victim', new_value: 'Tamper Renamed' }
    const owner = await read(victim)
    expect(owner.data).toEqual([row])
    expect((await read(orgAdmin)).data).toEqual([row])

    for (const [who, client] of [
      ['student', stu],
      ['instructor', ins],
      ['cross-org admin', crossAdmin],
    ] as const) {
      const res = await read(client)
      expect(res.error?.message ?? null, who).toBeNull()
      expect(res.data, who).toEqual([])
    }
    expect((await read(anonClient())).error?.code, 'anon').toBe(DENIED)

    const id = owner.data?.[0]?.id
    const before = await changesOf(victimId)
    for (const [who, client] of [
      ['person', victim],
      ['admin', orgAdmin],
    ] as const) {
      const table = () => client.from('user_identity_changes')
      const forged = await table().insert({
        organization_id: orgId,
        user_id: victimId,
        changed_by: adminId,
        field: 'full_name',
        new_value: 'Forged',
      })
      expect(forged.error?.code, `${who} insert`).toBe(DENIED)
      const edited = await table().update({ new_value: 'Forged' }).eq('id', id)
      expect(edited.error?.code, `${who} update`).toBe(DENIED)
      const hidden = await table().update({ deleted_at: STAMP }).eq('id', id)
      expect(hidden.error?.code, `${who} soft delete`).toBe(DENIED)
      const removed = await table().delete().eq('id', id)
      expect(removed.error?.code, `${who} delete`).toBe(DENIED)
    }
    expect(await changesOf(victimId)).toEqual(before)
  })
})
