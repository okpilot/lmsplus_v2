/**
 * Red Team Spec: reach of the access code shown to the sitting's invigilator (Vectors RB, RC, RD, #1916)
 *
 * Fixture: an open sitting invigilated by instructor I; one admitted entry of student S with an
 * issued, unconsumed code.
 *
 * RB: an unassigned same-org instructor, a cross-org admin, the candidate S and an anon client call
 * list_invigilation_roster. Expected: refused, no row returned.
 * RC: I selects internal_exam_codes directly (own sitting's code by id, then unfiltered).
 * Expected: zero rows. The row exists (service role).
 * RD: I redeems S's code through start_internal_exam_session. Expected: `code_not_yours`, the code
 * stays unconsumed, I gets no session. CONTROL: S redeems the same code.
 * CONTROL (all): I reads the plaintext code through list_invigilation_roster.
 *
 * Hermetic: throwaway users; sittings carry EXAM_SITTING_E2E_PREFIX; afterEach soft-deletes the
 * created sessions, then cleanupSittingFixtures (codes, entries, candidates, sittings).
 */

import { expect, test } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import {
  admitEntriesAsService,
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
type CodeRow = { id: string; code: string }

const MARKER = 'redteam-roster-code-reach'
const INS = { email: `${MARKER}-ins@lmsplus.local`, password: `${MARKER}-ins-2026!` }
const OTHER = { email: `${MARKER}-other@lmsplus.local`, password: `${MARKER}-other-2026!` }
const STU = { email: `${MARKER}-stu@lmsplus.local`, password: `${MARKER}-stu-2026!` }

function anonClient(): SupabaseClient {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!key) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321', key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

const readRoster = (client: SupabaseClient, sittingId: string) =>
  client.rpc('list_invigilation_roster', { p_sitting_id: sittingId, p_limit: 50, p_offset: 0 })

test.describe('Red Team: the roster code reaches only the assigned invigilator (RB, RC, RD)', () => {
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
    const errors: string[] = []
    try {
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .in('student_id', [stuId, insId])
        .is('deleted_at', null)
        .select('id')
      if (error) errors.push(`sessions: ${error.message}`)
      else if (data.length > 0) console.log(`afterEach: soft-deleted ${data.length} session(s)`)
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

  async function readCode(sittingId: string): Promise<CodeRow> {
    const entry = await admin
      .from('exam_sitting_entries')
      .select('id')
      .eq('sitting_id', sittingId)
      .eq('user_id', stuId)
      .is('deleted_at', null)
      .single()
    if (entry.error) throw new Error(`entry: ${entry.error.message}`)
    const { data, error } = await admin
      .from('internal_exam_codes')
      .select('id, code')
      .eq('sitting_entry_id', entry.data.id)
      .is('voided_at', null)
      .is('deleted_at', null)
      .single()
    if (error) throw new Error(`code: ${error.message}`)
    return data as CodeRow
  }

  /** Open sitting with one admitted entry and one live code; asserts I reads that code. */
  async function openSittingWithCode(): Promise<{ sittingId: string; code: CodeRow }> {
    const sittingId = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sittingId)
    const s = { p_sitting_id: sittingId }
    const steps: [string, Record<string, unknown>][] = [
      ['add_exam_sitting_candidates', { ...s, p_user_ids: [stuId] }],
      ['add_exam_sitting_entries', { ...s, p_user_ids: [stuId], p_subject_ids: [subjectId] }],
      ['issue_sitting_exam_codes', s],
      ['start_exam_sitting', s],
    ]
    for (const [fn, args] of steps) {
      const { error } = await egmontAdmin.rpc(fn, args)
      if (error) throw new Error(`${fn}: ${error.message}`)
    }
    await admitEntriesAsService(admin, sittingId)
    const code = await readCode(sittingId)

    // CONTROL: the assigned invigilator reads the plaintext code.
    const { data, error } = await readRoster(ins, sittingId)
    expect(error?.message ?? null, 'invigilator roster').toBeNull()
    expect(data, 'invigilator rows').toHaveLength(1)
    expect(data[0]).toMatchObject({ user_id: stuId, status: 'ready', code: code.code, email: null })
    return { sittingId, code }
  }

  async function consumedAt(codeId: string): Promise<string | null> {
    const { data, error } = await admin
      .from('internal_exam_codes')
      .select('consumed_at')
      .eq('id', codeId)
      .single()
    if (error) throw new Error(`code read: ${error.message}`)
    return data.consumed_at as string | null
  }

  test('RB: nobody but the assigned invigilator of the sitting receives the live code', async () => {
    const { sittingId } = await openSittingWithCode()
    for (const [who, client, refusal] of [
      ['unassigned instructor', other, /sitting_not_found/],
      ['cross-org admin', crossAdmin, /sitting_not_found/],
      ['candidate', stu, /not_staff/],
      ['anon', anonClient(), /permission denied for function list_invigilation_roster/],
    ] as const) {
      const { data, error } = await readRoster(client, sittingId)
      expect(error?.message ?? `${who}: no error`, who).toMatch(refusal)
      expect(data, `${who} data`).toBeNull()
    }
  })

  test('RC: the assigned invigilator reads no internal_exam_codes row directly', async () => {
    const { code } = await openSittingWithCode()
    const own = await ins.from('internal_exam_codes').select('id, code').eq('id', code.id)
    expect(own.error?.message ?? null, 'own sitting code').toBeNull()
    expect(own.data, 'own sitting code').toEqual([])
    const all = await ins.from('internal_exam_codes').select('id, code').limit(10)
    expect(all.error?.message ?? null, 'unfiltered').toBeNull()
    expect(all.data, 'unfiltered').toEqual([])

    // CONTROL: the same query returns the row to an org admin.
    const ctl = await egmontAdmin.from('internal_exam_codes').select('id, code').eq('id', code.id)
    expect(ctl.error?.message ?? null, 'admin').toBeNull()
    expect(ctl.data, 'admin').toEqual([code])
  })

  test("RD: the invigilator cannot redeem the candidate's code", async () => {
    const { code } = await openSittingWithCode()
    const args = { p_code: code.code, p_declaration_version: 'remote-v1' }
    const stolen = await ins.rpc('start_internal_exam_session', args)
    expect(stolen.error?.message ?? `started ${JSON.stringify(stolen.data)}`).toMatch(
      /code_not_yours/,
    )
    expect(await consumedAt(code.id), 'consumed_at after the attempt').toBeNull()
    const insSessions = await admin
      .from('quiz_sessions')
      .select('id')
      .eq('student_id', insId)
      .is('deleted_at', null)
    expect(insSessions.error?.message ?? null).toBeNull()
    expect(insSessions.data, 'invigilator sessions').toEqual([])

    // CONTROL: the owner redeems the same code.
    const own = await stu.rpc('start_internal_exam_session', args)
    expect(own.error?.message ?? null, 'owner start').toBeNull()
    expect(own.data, 'owner start').toHaveLength(1)
    const row = own.data[0]
    const { data: session, error } = await admin
      .from('quiz_sessions')
      .select('student_id, mode, subject_id, total_questions, time_limit_seconds, config')
      .eq('id', row.session_id)
      .single()
    expect(error?.message ?? null, 'owner session').toBeNull()
    expect(session).toMatchObject({
      student_id: stuId,
      mode: 'internal_exam',
      subject_id: subjectId,
      total_questions: row.total_questions,
      time_limit_seconds: row.time_limit_seconds,
      config: { question_ids: row.question_ids, pass_mark: row.pass_mark },
    })
    expect(row.total_questions).toBeGreaterThan(0)
    expect(row.question_ids).toHaveLength(row.total_questions)
    expect(await consumedAt(code.id), 'consumed_at after the owner').not.toBeNull()
  })
})
