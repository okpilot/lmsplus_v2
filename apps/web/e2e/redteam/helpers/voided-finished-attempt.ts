import type { SupabaseClient } from '@supabase/supabase-js'
import { randomCode } from '../../helpers/code-gen'
import { getAdminClient } from '../../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  insertEntry,
  insertMarkedSubject,
  type SittingTrack,
} from './exam-sitting-seed'
import { createAuthenticatedClient } from './redteam-client'
import { upsertUser } from './seed-core'
import { E2E_REDTEAM_NOTE_MARKER } from './seed-markers'
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './seed-users'

type Admin = ReturnType<typeof getAdminClient>

export type VoidedAttemptFixture = {
  admin: Admin
  orgAdmin: SupabaseClient
  orgAdminId: string
  orgId: string
  insId: string
  stuId: string
  stu: SupabaseClient
  track: SittingTrack
  sessionIds: string[]
  questionIds: string[]
}

export type FinishedAttempt = {
  sessionId: string
  mc: { id: string; correct_option_id: string; explanation_text: string | null }
  sa: { id: string; canonical_answer: string }
}

export const SA_CANONICAL = 'cleared to land runway two seven'

/** Signs in a marked student and instructor of the Egmont org, and the red-team admin. */
export async function setupVoidedAttemptFixture(user: string): Promise<VoidedAttemptFixture> {
  const admin = getAdminClient()
  const a = await seedRedTeamAdmin()
  const insId = await upsertUser(
    admin,
    `${user}-i@lmsplus.local`,
    `${user}-i-2026!`,
    a.orgId,
    'instructor',
  )
  const stuId = await upsertUser(admin, `${user}-s@lmsplus.local`, `${user}-s-2026!`, a.orgId)
  return {
    admin,
    orgAdmin: await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD),
    orgAdminId: a.adminUserId,
    orgId: a.orgId,
    insId,
    stuId,
    stu: await createAuthenticatedClient(`${user}-s@lmsplus.local`, `${user}-s-2026!`),
    track: { sittingIds: [], subjectIds: [], adminId: a.adminUserId },
    sessionIds: [],
    questionIds: [],
  }
}

/** One seeded multiple-choice question and one new marked short_answer question of the org. */
async function questions(f: VoidedAttemptFixture) {
  const { data: mc, error: mcErr } = await f.admin
    .from('questions')
    .select(
      'id, bank_id, subject_id, topic_id, subtopic_id, created_by, correct_option_id, explanation_text',
    )
    .eq('organization_id', f.orgId)
    .eq('question_type', 'multiple_choice')
    .eq('status', 'active')
    .is('deleted_at', null)
    .not('correct_option_id', 'is', null)
    .order('id')
    .limit(1)
    .single()
  if (mcErr || !mc) throw new Error(`mc question: ${mcErr?.message}`)
  const number = `${E2E_REDTEAM_NOTE_MARKER} voided-sa ${crypto.randomUUID().slice(0, 8)}`
  const { data: sa, error: saErr } = await f.admin
    .from('questions')
    .insert({
      organization_id: f.orgId,
      bank_id: mc.bank_id,
      subject_id: mc.subject_id,
      topic_id: mc.topic_id,
      subtopic_id: mc.subtopic_id,
      created_by: mc.created_by,
      question_number: number,
      question_text: `${number} fixture`,
      question_type: 'short_answer',
      difficulty: 'medium',
      status: 'active',
      options: [],
      correct_option_id: null,
      canonical_answer: SA_CANONICAL,
      accepted_synonyms: [],
      dialog_template: null,
      blanks_config: [],
      explanation_text: `${number} explanation`,
    })
    .select('id, canonical_answer')
    .single()
  if (saErr || !sa) throw new Error(`short_answer question: ${saErr?.message}`)
  f.questionIds.push(sa.id)
  return {
    mc: {
      id: mc.id as string,
      correct_option_id: mc.correct_option_id as string,
      explanation_text: mc.explanation_text as string | null,
    },
    sa: { id: sa.id as string, canonical_answer: sa.canonical_answer as string },
  }
}

/** A finished, passed internal-exam attempt of the student in a live sitting, with two graded correct answers. */
export async function finishedAttemptWithAnswers(
  f: VoidedAttemptFixture,
): Promise<FinishedAttempt> {
  const { mc, sa } = await questions(f)
  const sid = await createSittingRpc(f.orgAdmin, f.insId)
  f.track.sittingIds.push(sid)
  const start = await f.orgAdmin.rpc('start_exam_sitting', { p_sitting_id: sid })
  if (start.error) throw new Error(`start_exam_sitting: ${start.error.message}`)
  const subjectId = await insertMarkedSubject(f.admin)
  f.track.subjectIds.push(subjectId)
  const cand = await f.admin
    .from('exam_sitting_candidates')
    .insert({ organization_id: f.orgId, sitting_id: sid, user_id: f.stuId })
  if (cand.error && cand.error.code !== '23505') throw new Error(`candidate: ${cand.error.message}`)
  const eid = await insertEntry(f.admin, {
    orgId: f.orgId,
    sittingId: sid,
    userId: f.stuId,
    subjectId,
  })
  const s = await f.admin
    .from('quiz_sessions')
    .insert({
      organization_id: f.orgId,
      student_id: f.stuId,
      mode: 'internal_exam',
      subject_id: subjectId,
      config: { pass_mark: 75, question_ids: [mc.id, sa.id] },
      total_questions: 2,
      time_limit_seconds: 600,
      started_at: new Date(Date.now() - 120_000).toISOString(),
      ended_at: new Date(Date.now() - 60_000).toISOString(),
      score_percentage: 100,
      passed: true,
      correct_count: 2,
    })
    .select('id')
    .single()
  if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
  const sessionId = s.data.id as string
  f.sessionIds.push(sessionId)
  const answers = [
    { question_id: mc.id, selected_option_id: mc.correct_option_id, response_text: null },
    { question_id: sa.id, selected_option_id: null, response_text: sa.canonical_answer },
  ]
  const qsa = await f.admin.from('quiz_session_answers').insert(
    answers.map((r) => ({
      ...r,
      session_id: sessionId,
      is_correct: true,
      response_time_ms: 1000,
    })),
  )
  if (qsa.error) throw new Error(`quiz_session_answers: ${qsa.error.message}`)
  const sr = await f.admin.from('student_responses').insert(
    answers.map((r) => ({
      ...r,
      organization_id: f.orgId,
      student_id: f.stuId,
      session_id: sessionId,
      is_correct: true,
      response_time_ms: 1000,
    })),
  )
  if (sr.error) throw new Error(`student_responses: ${sr.error.message}`)
  const c = await f.admin.from('internal_exam_codes').insert({
    code: randomCode(),
    organization_id: f.orgId,
    issued_by: f.orgAdminId,
    sitting_entry_id: eid,
    student_id: f.stuId,
    subject_id: subjectId,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    consumed_at: new Date().toISOString(),
    consumed_session_id: sessionId,
  })
  if (c.error) throw new Error(`code: ${c.error.message}`)
  return { sessionId, mc, sa }
}

/** The org admin voids the finished attempt as misconduct; throws unless the row is voided. */
export async function voidForMisconduct(f: VoidedAttemptFixture, sessionId: string): Promise<void> {
  const r = await f.orgAdmin.rpc('end_finished_attempt_misconduct', {
    p_session_id: sessionId,
    p_text: `${E2E_REDTEAM_NOTE_MARKER} voided-attempt`,
  })
  if (r.error) throw new Error(`end_finished_attempt_misconduct: ${r.error.message}`)
  const row = await f.admin.from('quiz_sessions').select('voided_at').eq('id', sessionId).single()
  if (row.error || !row.data?.voided_at)
    throw new Error(`void: ${row.error?.message ?? 'not voided'}`)
}

/** Soft-deletes sessions and marked questions, then the sitting fixtures; throws the collected errors. */
export async function cleanupVoidedAttemptFixture(f: VoidedAttemptFixture): Promise<void> {
  const errors: string[] = []
  const now = new Date().toISOString()
  const sess = f.sessionIds.splice(0)
  const qs = f.questionIds.splice(0)
  for (const [label, table, ids] of [
    ['sessions', 'quiz_sessions', sess],
    ['questions', 'questions', qs],
  ] as const) {
    if (ids.length === 0) continue
    try {
      const { data, error } = await f.admin
        .from(table)
        .update({ deleted_at: now })
        .in('id', ids)
        .is('deleted_at', null)
        .select('id')
      if (error) errors.push(`${label}: ${error.message}`)
      else if ((data?.length ?? 0) < ids.length)
        errors.push(`${label}: expected ${ids.length} row(s), updated ${data?.length ?? 0}`)
    } catch (e) {
      errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  try {
    await cleanupSittingFixtures(f.admin, f.track)
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e))
  }
  if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
}
