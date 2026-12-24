import { randomCode } from '../../helpers/code-gen'
import { createSittingRpc, insertEntry, insertMarkedSubject } from './exam-sitting-seed'
import { type SeedAnswer, saveAndFinish } from './finish-session'
import type { VoidedAttemptFixture } from './voided-finished-attempt'

export type McQuestion = { id: string; key: string; subjectId: string }

export type GradedAttempt = {
  sessionId: string
  subjectId: string
  /** Answered with the correct option. */
  right: McQuestion & { selected: string }
  /** Answered with a wrong option. */
  wrong: McQuestion & { selected: string }
}

/** Four active multiple-choice questions of one subject of the org. */
export async function pickMcQuestions(f: VoidedAttemptFixture): Promise<McQuestion[]> {
  const { data, error } = await f.admin
    .from('questions')
    .select('id, correct_option_id, subject_id')
    .eq('organization_id', f.orgId)
    .eq('question_type', 'multiple_choice')
    .eq('status', 'active')
    .is('deleted_at', null)
    .not('correct_option_id', 'is', null)
    .order('subject_id')
    .order('id')
  if (error) throw new Error(`mc questions: ${error.message}`)
  const rows = (data ?? []).map((r) => ({
    id: r.id as string,
    key: r.correct_option_id as string,
    subjectId: r.subject_id as string,
  }))
  for (const first of rows) {
    const same = rows.filter((r) => r.subjectId === first.subjectId)
    if (same.length >= 4) return same.slice(0, 4)
  }
  throw new Error('mc questions: no subject holds 4')
}

/**
 * An internal-exam attempt in a live exam sitting that the student saves and finishes through the
 * database functions: `right` answered right, `wrong` answered wrong. `answers` replaces the two
 * default option answers, for other question types.
 */
export async function gradedAttempt(
  f: VoidedAttemptFixture,
  right: McQuestion,
  wrong: McQuestion,
  answers?: SeedAnswer[],
): Promise<GradedAttempt> {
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
  const entryId = await insertEntry(f.admin, {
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
      config: { pass_mark: 75, question_ids: [right.id, wrong.id] },
      total_questions: 2,
      time_limit_seconds: 600,
    })
    .select('id')
    .single()
  if (s.error || !s.data) throw new Error(`session: ${s.error?.message}`)
  const sessionId = s.data.id as string
  f.sessionIds.push(sessionId)
  const code = await f.admin.from('internal_exam_codes').insert({
    code: randomCode(),
    organization_id: f.orgId,
    issued_by: f.orgAdminId,
    sitting_entry_id: entryId,
    student_id: f.stuId,
    subject_id: subjectId,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    consumed_at: new Date().toISOString(),
    consumed_session_id: sessionId,
  })
  if (code.error) throw new Error(`code: ${code.error.message}`)
  const wrongOption = wrong.key === 'a' ? 'b' : 'a'
  const given = answers ?? [
    { question_id: right.id, answer: { selected_option_id: right.key } },
    { question_id: wrong.id, answer: { selected_option_id: wrongOption } },
  ]
  const fin = await saveAndFinish(f.stu, sessionId, given)
  if (fin.error) throw new Error(`finish_quiz_session: ${fin.error.message}`)
  return {
    sessionId,
    subjectId,
    right: { ...right, selected: right.key },
    wrong: { ...wrong, selected: wrongOption },
  }
}
