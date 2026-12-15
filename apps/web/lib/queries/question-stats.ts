import { createServerSupabaseClient } from '@repo/db/server'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { hasLiveInternalExam } from './live-internal-exam'

export type QuestionStats = {
  timesSeen: number
  correctCount: number
  incorrectCount: number
  lastAnswered: string | null
}

export async function getQuestionStats(questionId: string): Promise<QuestionStats> {
  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) throw new Error('Not authenticated')
  // A live internal exam closes the answer history (#1397): refuse instead of returning zeros.
  if (await hasLiveInternalExam(supabase)) {
    throw new Error('Statistics are unavailable while an internal exam is running')
  }

  const rows = await fetchResponses(supabase, user.id, questionId)
  const total = rows.length
  const correct = rows.filter((r) => r.is_correct).length

  return {
    timesSeen: total,
    correctCount: correct,
    incorrectCount: total - correct,
    lastAnswered: rows[0]?.created_at ?? null,
  }
}

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

const MAX_RESPONSE_ROWS = 500

async function fetchResponses(
  supabase: SupabaseClient,
  userId: string,
  questionId: string,
): Promise<{ is_correct: boolean | null; created_at: string | null }[]> {
  const { data, error } = await supabase
    .from('counted_student_responses')
    .select('is_correct, created_at')
    .eq('student_id', userId)
    .eq('question_id', questionId)
    .order('created_at', { ascending: false })
    .limit(MAX_RESPONSE_ROWS)

  if (error) throw new Error(`Failed to fetch responses: ${error.message}`)

  return data ?? []
}
