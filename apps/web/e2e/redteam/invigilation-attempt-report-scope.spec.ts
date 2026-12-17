/**
 * Red Team Spec: invigilator attempt report RPCs (Vectors QC, QD, #1924)
 *
 * QC (idor): get_invigilation_report_session, list_invigilation_report_answers,
 * list_invigilation_report_questions, get_invigilation_report_answer_keys on a finished attempt.
 * Owner student → not_staff; non-invigilator instructor and cross-org admin → sitting_not_found;
 * the invigilator after reassignment away → sitting_not_found; the org admin on an ended
 * quick_quiz session → sitting_not_found. CONTROL: the invigilator before reassignment, the new
 * invigilator after it, and the org admin read every RPC.
 *
 * QD (answer-oracle): on a running attempt (ended_at NULL, answer row present) every RPC →
 * sitting_not_found. list_invigilation_report_questions with an unanswered question id returns
 * only the answered one. After end_finished_attempt_misconduct score fields are NULL; the key and
 * stored is_correct stay (Decision 300). CONTROL: the same attempt once ended returns its key.
 *
 * Hermetic: sittings/subjects carry the sitting E2E prefixes; afterEach soft-deletes sessions,
 * then cleanupSittingFixtures.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomCode } from '../helpers/code-gen'
import { must } from '../helpers/narrow'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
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
const USER = 'redteam-invrep'
const INS = { email: `${USER}-i@lmsplus.local`, password: `${USER}-i-2026!` }
const INS2 = { email: `${USER}-i2@lmsplus.local`, password: `${USER}-i2-2026!` }
const STU = { email: `${USER}-s@lmsplus.local`, password: `${USER}-s-2026!` }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args)
  return { data: data as unknown, err: error ? error.message : null }
}

test.describe('Red Team: invigilation attempt report scope (QC, QD)', () => {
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
  let stuId: string
  let q1: string
  let q1Key: string
  let q2: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  function rpcs(sessionId: string, questionIds: string[]): [string, Record<string, unknown>][] {
    return [
      ['get_invigilation_report_session', { p_session_id: sessionId }],
      ['list_invigilation_report_answers', { p_session_id: sessionId }],
      [
        'list_invigilation_report_questions',
        { p_session_id: sessionId, p_question_ids: questionIds },
      ],
      ['get_invigilation_report_answer_keys', { p_session_id: sessionId }],
    ]
  }

  async function expectAll(client: SupabaseClient, sessionId: string, err: string, who: string) {
    for (const [fn, args] of rpcs(sessionId, [q1])) {
      const r = await call(client, fn, args)
      expect(r.err, `${who} ${fn}`).toBe(err)
      expect(r.data, `${who} ${fn} data`).toBeNull()
    }
  }

  async function expectReads(client: SupabaseClient, sessionId: string, who: string) {
    for (const [fn, args] of rpcs(sessionId, [q1])) {
      const r = await call(client, fn, args)
      expect(r.err, `${who} ${fn}`).toBeNull()
      expect((r.data as Row[]).length, `${who} ${fn} rows`).toBeGreaterThan(0)
    }
  }

  /** Attempt by STU in a sitting invigilated by INS; one MC answer row on q1. */
  async function attempt(ended: boolean) {
    await clearOpenSessions(admin, stuId, 'invigilation-attempt-report')
    const sid = await createSittingRpc(egmontAdmin, insId)
    track.sittingIds.push(sid)
    expect((await call(egmontAdmin, 'start_exam_sitting', { p_sitting_id: sid })).err).toBeNull()
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: stuId, subjectId })
    const s = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: stuId,
        mode: 'internal_exam',
        subject_id: subjectId,
        config: { pass_mark: 75, question_ids: [q1], e2e_marker: MARKER },
        total_questions: 1,
        time_limit_seconds: 3600,
        started_at: new Date(Date.now() - 120_000).toISOString(),
        ended_at: ended ? new Date(Date.now() - 60_000).toISOString() : null,
        score_percentage: ended ? 100 : null,
        passed: ended ? true : null,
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
      student_id: stuId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (c.error) throw new Error(`code: ${c.error.message}`)
    const a = await admin.from('quiz_session_answers').insert({
      session_id: sessionId,
      question_id: q1,
      selected_option_id: q1Key,
      is_correct: true,
      response_time_ms: 1000,
    })
    if (a.error) throw new Error(`answer: ${a.error.message}`)
    return { sessionId, sittingId: sid, subjectId }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    track.adminId = a.adminUserId
    const x = await seedCrossOrgAdmin()
    insId = await upsertUser(admin, INS.email, INS.password, orgId, 'instructor')
    ins2Id = await upsertUser(admin, INS2.email, INS2.password, orgId, 'instructor')
    stuId = await upsertUser(admin, STU.email, STU.password, orgId)
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    crossAdmin = await createAuthenticatedClient(x.email, x.password)
    ins = await createAuthenticatedClient(INS.email, INS.password)
    ins2 = await createAuthenticatedClient(INS2.email, INS2.password)
    stu = await createAuthenticatedClient(STU.email, STU.password)
    const { data, error } = await admin
      .from('questions')
      .select('id, correct_option_id')
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .not('correct_option_id', 'is', null)
      .order('id')
      .limit(2)
    if (error) throw new Error(`questions: ${error.message}`)
    if (!data || data.length < 2) throw new Error('need 2 active MC questions')
    const first = must(data[0], 'question 1')
    q1 = first.id as string
    q1Key = first.correct_option_id as string
    q2 = must(data[1], 'question 2').id as string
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

  test('QC: owner, foreign instructor, cross-org admin, reassigned-away invigilator refused', async () => {
    const { sessionId, sittingId, subjectId } = await attempt(true)

    // CONTROL: invigilator and org admin read every RPC.
    await expectReads(ins, sessionId, 'invigilator')
    await expectReads(egmontAdmin, sessionId, 'org admin')
    const own = await call(ins, 'get_invigilation_report_session', { p_session_id: sessionId })
    expect((own.data as Row[])[0]).toMatchObject({ sitting_id: sittingId, student_id: stuId })

    await expectAll(stu, sessionId, 'not_staff', 'owner')
    await expectAll(ins2, sessionId, 'sitting_not_found', 'foreign instructor')
    await expectAll(crossAdmin, sessionId, 'sitting_not_found', 'cross-org admin')

    const re = await admin
      .from('exam_sittings')
      .update({ invigilator_id: ins2Id })
      .eq('id', sittingId)
      .select('id')
    expect(re.error).toBeNull()
    expect(re.data).toHaveLength(1)
    await expectAll(ins, sessionId, 'sitting_not_found', 'reassigned-away invigilator')
    // CONTROL: the new invigilator now reads it.
    await expectReads(ins2, sessionId, 'new invigilator')

    // Non-internal_exam session of the same student, ended, with an answer row.
    const p = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: stuId,
        mode: 'quick_quiz',
        subject_id: subjectId,
        config: { question_ids: [q1], e2e_marker: MARKER },
        total_questions: 1,
        started_at: new Date(Date.now() - 60_000).toISOString(),
        ended_at: new Date().toISOString(),
      })
      .select('id')
      .single()
    if (p.error || !p.data) throw new Error(`practice: ${p.error?.message}`)
    const practiceId = p.data.id as string
    sessionIds.push(practiceId)
    const pa = await admin.from('quiz_session_answers').insert({
      session_id: practiceId,
      question_id: q1,
      selected_option_id: q1Key,
      is_correct: true,
      response_time_ms: 1000,
    })
    if (pa.error) throw new Error(`practice answer: ${pa.error.message}`)
    await expectAll(egmontAdmin, practiceId, 'sitting_not_found', 'org admin on quick_quiz')
  })

  test('QD: no key before end, no foreign question, void nulls the score only', async () => {
    const { sessionId } = await attempt(false)
    await expectAll(ins, sessionId, 'sitting_not_found', 'invigilator on running attempt')
    await expectAll(egmontAdmin, sessionId, 'sitting_not_found', 'admin on running attempt')

    // CONTROL: once ended, the same attempt yields its key.
    const end = await admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString(), score_percentage: 100, passed: true })
      .eq('id', sessionId)
      .select('id')
    expect(end.error).toBeNull()
    expect(end.data).toHaveLength(1)
    const keys = await call(ins, 'get_invigilation_report_answer_keys', { p_session_id: sessionId })
    expect(keys.err).toBeNull()
    expect(keys.data).toEqual([
      {
        question_id: q1,
        question_type: 'multiple_choice',
        blank_index: null,
        answer_key: null,
        correct_option_id: q1Key,
      },
    ])

    const qs = await call(ins, 'list_invigilation_report_questions', {
      p_session_id: sessionId,
      p_question_ids: [q1, q2],
    })
    expect(qs.err).toBeNull()
    expect((qs.data as Row[]).map((r) => r.id)).toEqual([q1])
    expect(JSON.stringify(qs.data)).not.toContain('correct_option_id')

    // CONTROL: before the void the score is visible.
    const pre = await call(ins, 'get_invigilation_report_session', { p_session_id: sessionId })
    expect((pre.data as Row[])[0]).toMatchObject({ passed: true, voided_at: null })
    expect(Number(must((pre.data as Row[])[0], 'pre row').score_percentage)).toBe(100)

    const v = await call(egmontAdmin, 'end_finished_attempt_misconduct', {
      p_session_id: sessionId,
      p_text: `${MARKER} report`,
    })
    expect(v.err).toBeNull()
    const voidedKeys = await call(ins, 'get_invigilation_report_answer_keys', {
      p_session_id: sessionId,
    })
    expect(voidedKeys.err).toBeNull()
    expect(voidedKeys.data).toEqual(keys.data)
    const ans = await call(ins, 'list_invigilation_report_answers', { p_session_id: sessionId })
    expect(ans.err).toBeNull()
    expect(ans.data).toHaveLength(1)
    expect(must((ans.data as Row[])[0], 'answer row').is_correct).toBe(true)
    const sum = await call(ins, 'get_invigilation_report_session', { p_session_id: sessionId })
    expect((sum.data as Row[])[0]).toMatchObject({
      score_percentage: null,
      passed: null,
      correct_count: null,
    })
    expect(must((sum.data as Row[])[0], 'summary row').voided_at).not.toBeNull()
  })
})
