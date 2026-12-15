/**
 * Fixtures for the live-internal-exam closure specs (#1397): the attacker's own ended practice
 * session with graded answers, a saved draft and a comment, plus a live exam-mode session.
 * Every row carries E2E_REDTEAM_LIVE_EXAM_MARKER. student_responses / quiz_session_answers are
 * immutable and stay; fsrs_cards are updated in place and stay.
 */

import { getAdminClient } from '../../helpers/supabase'
import { saveAndFinish } from './finish-session'
import { createAuthenticatedClient } from './redteam-client'
import { E2E_REDTEAM_LIVE_EXAM_MARKER as MARKER } from './seed-markers'
import { ATTACKER_EMAIL, ATTACKER_PASSWORD, seedRedTeamUsers } from './seed-users'

type Admin = ReturnType<typeof getAdminClient>
export type LiveExamQuestion = {
  id: string
  key: string
  explanation: string
  subjectId: string
  topicId: string
}

export type LiveExamContext = {
  admin: Admin
  student: Awaited<ReturnType<typeof createAuthenticatedClient>>
  studentId: string
  orgId: string
  /** Two MC questions of one topic; `key` is the correct option id. */
  questions: [LiveExamQuestion, LiveExamQuestion]
}

export async function setupLiveExamContext(): Promise<LiveExamContext> {
  const admin = getAdminClient()
  const { attackerUserId, orgId } = await seedRedTeamUsers()
  const student = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
  const { data, error } = await admin
    .from('questions')
    .select('id, correct_option_id, explanation_text, subject_id, topic_id')
    .eq('organization_id', orgId)
    .eq('question_type', 'multiple_choice')
    .eq('status', 'active')
    .neq('explanation_text', '')
    .is('deleted_at', null)
    .order('id', { ascending: true })
  if (error) throw new Error(`setupLiveExamContext questions: ${error.message}`)
  const rows: LiveExamQuestion[] = (data ?? []).map((r) => ({
    id: r.id as string,
    key: r.correct_option_id as string,
    explanation: r.explanation_text as string,
    subjectId: r.subject_id as string,
    topicId: r.topic_id as string,
  }))
  for (const first of rows) {
    const second = rows.find((r) => r.topicId === first.topicId && r.id !== first.id)
    if (second)
      return { admin, student, studentId: attackerUserId, orgId, questions: [first, second] }
  }
  throw new Error('setupLiveExamContext: no topic holds 2 active MC questions with an explanation')
}

/** Inserts an open session of `mode` for the student over both questions; returns its id. */
export async function insertOpenSession(
  ctx: LiveExamContext,
  mode: 'quick_quiz' | 'mock_exam' | 'internal_exam',
): Promise<string> {
  const ids = ctx.questions.map((q) => q.id)
  const { data, error } = await ctx.admin
    .from('quiz_sessions')
    .insert({
      organization_id: ctx.orgId,
      student_id: ctx.studentId,
      mode,
      subject_id: ctx.questions[0].subjectId,
      total_questions: ids.length,
      time_limit_seconds: mode === 'quick_quiz' ? null : 3600,
      config: { question_ids: ids, pass_mark: 75, e2e_marker: MARKER },
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(`insertOpenSession ${mode}: ${error?.message}`)
  return data.id as string
}

/** An ended practice session: question 1 answered right, question 2 answered wrong. */
export async function seedEndedPractice(ctx: LiveExamContext): Promise<string> {
  const id = await insertOpenSession(ctx, 'quick_quiz')
  const [right, wrong] = ctx.questions
  const { error } = await saveAndFinish(ctx.student, id, [
    { question_id: right.id, answer: { selected_option_id: right.key } },
    { question_id: wrong.id, answer: { selected_option_id: wrong.key === 'a' ? 'b' : 'a' } },
  ])
  if (error) throw new Error(`seedEndedPractice: ${error.message}`)
  return id
}

/** A saved draft and a comment on question 1, both owned by the student. */
export async function seedDraftAndComment(ctx: LiveExamContext): Promise<void> {
  const [q] = ctx.questions
  const { error: draftErr } = await ctx.admin.from('quiz_drafts').insert({
    student_id: ctx.studentId,
    organization_id: ctx.orgId,
    session_config: { e2e_marker: MARKER },
    question_ids: [q.id],
    answers: { [q.id]: { selectedOptionId: q.key } },
  })
  if (draftErr) throw new Error(`seed draft: ${draftErr.message}`)
  const { error: commentErr } = await ctx.admin
    .from('question_comments')
    .insert({ question_id: q.id, user_id: ctx.studentId, body: `${MARKER} answer is ${q.key}` })
  if (commentErr) throw new Error(`seed comment: ${commentErr.message}`)
}

/** Removes every marker row: sessions soft-deleted, drafts and comments hard-deleted (docs/database.md §3). */
export async function cleanupLiveExamFixtures(admin: Admin, studentId: string): Promise<void> {
  const errors: string[] = []
  const sessions = await admin
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('config->>e2e_marker', MARKER)
    .is('deleted_at', null)
    .select('id')
  if (sessions.error) errors.push(`sessions: ${sessions.error.message}`)
  else if (sessions.data?.length) console.info(`[live-exam] soft-deleted ${sessions.data.length}`)
  const drafts = await admin
    .from('quiz_drafts')
    .delete()
    .eq('student_id', studentId)
    .eq('session_config->>e2e_marker', MARKER)
    .select('id')
  if (drafts.error) errors.push(`drafts: ${drafts.error.message}`)
  else if (drafts.data?.length) console.info(`[live-exam] deleted ${drafts.data.length} draft(s)`)
  const comments = await admin
    .from('question_comments')
    .delete()
    .eq('user_id', studentId)
    .like('body', `${MARKER}%`)
    .select('id')
  if (comments.error) errors.push(`comments: ${comments.error.message}`)
  else if (comments.data?.length)
    console.info(`[live-exam] deleted ${comments.data.length} comment(s)`)
  if (errors.length > 0) throw new Error(`cleanupLiveExamFixtures: ${errors.join('; ')}`)
}
