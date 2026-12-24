import { getAdminClient, TEST_EMAIL } from './supabase'

export const E2E_VOIDED_ATTEMPT_MARKER = '[E2E_VOIDED_ATTEMPT]'

export type VoidedAttempt = { sessionId: string; questionId: string }

/** Seeds an ended and voided internal-exam attempt of the shared E2E student, with no answers. */
export async function seedVoidedAttempt(): Promise<VoidedAttempt> {
  const admin = getAdminClient()
  const student = await admin
    .from('users')
    .select('id, organization_id')
    .eq('email', TEST_EMAIL)
    .is('deleted_at', null)
    .single()
  if (student.error) throw new Error(`student: ${student.error.message}`)
  const question = await admin
    .from('questions')
    .select('id, subject_id')
    .eq('organization_id', student.data.organization_id)
    .eq('question_type', 'multiple_choice')
    .is('deleted_at', null)
    .limit(1)
    .single()
  if (question.error) throw new Error(`question: ${question.error.message}`)

  const now = Date.now()
  const session = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: student.data.organization_id,
      student_id: student.data.id,
      mode: 'internal_exam',
      subject_id: question.data.subject_id,
      config: { pass_mark: 75, question_ids: [question.data.id] },
      total_questions: 1,
      started_at: new Date(now - 600_000).toISOString(),
      ended_at: new Date(now - 300_000).toISOString(),
      voided_at: new Date(now - 200_000).toISOString(),
      end_reason: 'misconduct',
      end_reason_text: E2E_VOIDED_ATTEMPT_MARKER,
      end_actor: 'admin',
    })
    .select('id')
    .single()
  if (session.error) throw new Error(`session: ${session.error.message}`)
  return { sessionId: session.data.id, questionId: question.data.id }
}

/** Adds one right answer to a seeded attempt. The row is immutable and stays. */
export async function seedRightAnswer({ sessionId, questionId }: VoidedAttempt): Promise<void> {
  const { error } = await getAdminClient().from('quiz_session_answers').insert({
    session_id: sessionId,
    question_id: questionId,
    selected_option_id: 'b',
    is_correct: true,
    response_time_ms: 1000,
  })
  if (error) throw new Error(`answer: ${error.message}`)
}

/** Soft-deletes one seeded attempt. Throws when no row changes. */
export async function removeVoidedAttempt(sessionId: string): Promise<void> {
  const { data, error } = await getAdminClient()
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', sessionId)
    .eq('end_reason_text', E2E_VOIDED_ATTEMPT_MARKER)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`removeVoidedAttempt: ${error.message}`)
  if (data.length === 0) throw new Error(`removeVoidedAttempt: ${sessionId} not soft-deleted`)
}
