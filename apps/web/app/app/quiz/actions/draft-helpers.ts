import type { createServerSupabaseClient } from '@repo/db/server'
import { PRACTICE_MODES } from '@/lib/constants/exam-modes'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

// The same limit as in the database trigger check_draft_limit: change both.
export const MAX_DRAFTS = 20

/**
 * Soft-deletes the practice session of a saved draft, because a student can have one active
 * session. PRACTICE_MODES limits the write: the student wrote the session id in the draft, and a
 * graded exam must not end here.
 */
export async function closePracticeSessionForDraft(
  supabase: SupabaseClient,
  sessionId: string,
  userId: string,
): Promise<void> {
  // Best effort: a failure here must not stop the resume.
  try {
    const { data, error } = await supabase
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', sessionId)
      .eq('student_id', userId)
      .is('ended_at', null)
      // A session that is already soft-deleted keeps its date.
      .is('deleted_at', null)
      .in('mode', PRACTICE_MODES as readonly string[])
      .select('id')
    if (error) {
      console.error('[closePracticeSession] Session close error:', error.message)
      return
    }
    if ((data?.length ?? 0) > 0) {
      console.log('[closePracticeSession] Session', sessionId, 'soft-deleted for user', userId)
    }
  } catch (err) {
    console.error('[closePracticeSession] Uncaught error:', err)
  }
}
