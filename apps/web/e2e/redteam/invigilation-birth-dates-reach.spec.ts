/**
 * Red Team Spec: reach of the date of birth shown to the sitting's invigilator (Vectors SY, SZ, #2319)
 *
 * Fixture: a scheduled sitting of today, invigilated by instructor I, with one entry of student S.
 * S has a stored and confirmed date of birth.
 *
 * SY: an unassigned same-org instructor, a cross-org admin, the candidate S and an anon client call
 * get_sitting_birth_dates. Expected: refused, no row returned.
 * SZ: I goes around the function: selects the row of S in `users`, unfiltered too, and calls the
 * function in schema `private`. Expected: no row of S; PGRST106 for the schema.
 * CONTROL (all): I reads the date of S through get_sitting_birth_dates.
 *
 * Hermetic: throwaway users; the sitting carries EXAM_SITTING_E2E_PREFIX; afterEach runs
 * cleanupSittingFixtures (entries, candidates, sittings).
 */

import { expect, test } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { ensureExamConfig, pickSubjectWithQuestions } from './helpers/seed-quiz'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = 'redteam-birth-dates-reach'
const INS = { email: `${MARKER}-ins@lmsplus.local`, password: `${MARKER}-ins-2026!` }
const OTHER = { email: `${MARKER}-other@lmsplus.local`, password: `${MARKER}-other-2026!` }
const STU = { email: `${MARKER}-stu@lmsplus.local`, password: `${MARKER}-stu-2026!` }
const BIRTH = '1987-11-23'
const CONFIRMED_AT = '2026-03-02T10:00:00.000Z'

function anonClient(): SupabaseClient {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!key) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321', key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

const readDates = (client: SupabaseClient, sittingId: string) =>
  client.rpc('get_sitting_birth_dates', { p_sitting_id: sittingId })

test.describe('Red Team: the date of birth reaches only the staff of the sitting (SY, SZ)', () => {
  let admin: Admin
  let orgId: string
  let subjectId: string
  let insId: string
  let stuId: string
  let egmontAdmin: SupabaseClient
  let crossAdmin: SupabaseClient
  let ins: SupabaseClient
  let other: SupabaseClient
  let stu: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const cross = await seedCrossOrgAdmin()
    orgId = a.orgId
    track.adminId = a.adminUserId
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    await upsertUser(admin, OTHER.email, OTHER.password, orgId, 'instructor')
    stuId = await upsertUser(admin, STU.email, STU.password, orgId, 'student')
    const { data, error } = await admin
      .from('users')
      .update({ date_of_birth: BIRTH, date_of_birth_confirmed_at: CONFIRMED_AT })
      .eq('id', stuId)
      .select('id')
    if (error || data.length !== 1) throw new Error(`birth date: ${error?.message ?? '0 rows'}`)
    const picked = await pickSubjectWithQuestions(admin, { orgId })
    subjectId = picked.subjectId
    await ensureExamConfig(orgId, subjectId, picked.topicId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    crossAdmin = await createAuthenticatedClient(cross.email, cross.password)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    other = await createAuthenticatedClient(OTHER.email, OTHER.password)
    stu = await createAuthenticatedClient(STU.email, STU.password)
  })

  test.afterEach(async () => {
    await cleanupSittingFixtures(admin, track)
  })

  /** Sitting with one entry of S; asserts that I reads the date of S. */
  async function sittingWithCandidate(): Promise<string> {
    const sittingId = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sittingId)
    const s = { p_sitting_id: sittingId, p_user_ids: [stuId] }
    const steps: [string, Record<string, unknown>][] = [
      ['add_exam_sitting_candidates', s],
      ['add_exam_sitting_entries', { ...s, p_subject_ids: [subjectId] }],
    ]
    for (const [fn, args] of steps) {
      const { error } = await egmontAdmin.rpc(fn, args)
      if (error) throw new Error(`${fn}: ${error.message}`)
    }

    // CONTROL: the assigned invigilator reads the stored date.
    const { data, error } = await readDates(ins, sittingId)
    expect(error?.message ?? null, 'invigilator').toBeNull()
    expect(data, 'invigilator rows').toEqual([
      {
        user_id: stuId,
        role: 'student',
        date_of_birth: BIRTH,
        date_of_birth_confirmed_at: expect.any(String),
      },
    ])
    expect(new Date(data[0].date_of_birth_confirmed_at).toISOString()).toBe(CONFIRMED_AT)
    return sittingId
  }

  test('SY: nobody but the staff of the sitting receives a date of birth', async () => {
    const sittingId = await sittingWithCandidate()
    for (const [who, client, refusal] of [
      ['unassigned instructor', other, 'sitting_not_found'],
      ['cross-org admin', crossAdmin, 'sitting_not_found'],
      ['candidate', stu, 'not_staff'],
      ['anon', anonClient(), 'permission denied for function get_sitting_birth_dates'],
    ] as const) {
      const { data, error } = await readDates(client, sittingId)
      expect(error?.message ?? `${who}: no error`, who).toBe(refusal)
      expect(data, `${who} data`).toBeNull()
    }
  })

  test('SZ: the assigned invigilator gets no date of birth around the function', async () => {
    const sittingId = await sittingWithCandidate()
    const own = await ins.from('users').select('id, date_of_birth').eq('id', stuId)
    expect(own.error?.message ?? null, 'row of the candidate').toBeNull()
    expect(own.data, 'row of the candidate').toEqual([])
    const all = await ins.from('users').select('id').limit(10)
    expect(all.error?.message ?? null, 'unfiltered').toBeNull()
    expect(all.data, 'unfiltered').toEqual([{ id: insId }])

    const direct = await ins
      .schema('private')
      .rpc('get_sitting_birth_dates', { p_sitting_id: sittingId })
    expect(direct.data, 'private schema').toBeNull()
    expect(direct.error?.code, 'private schema').toBe('PGRST106')

    // CONTROL: the same query returns the row to its owner.
    const ctl = await stu.from('users').select('id, date_of_birth').eq('id', stuId)
    expect(ctl.error?.message ?? null, 'owner').toBeNull()
    expect(ctl.data, 'owner').toEqual([{ id: stuId, date_of_birth: BIRTH }])
  })
})
