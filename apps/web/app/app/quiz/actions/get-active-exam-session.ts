'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { type ActiveExamSession, classifyActiveExamRow } from './_active-exam-row'
import { MAX_ACTIVE_EXAM_SESSIONS } from './_overdue-helpers'

export type { ActiveExamSession }

export type GetActiveExamSessionResult =
  | {
      success: true
      sessions: ActiveExamSession[]
      orphanedSessionIds: string[]
      expiredSessionIds: string[]
    }
  | { success: false; error: string }

export async function getActiveExamSession(): Promise<GetActiveExamSessionResult> {
  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return { success: false, error: 'Not authenticated' }

    const { data, error } = await supabase
      .from('quiz_sessions')
      .select(
        'id, mode, subject_id, started_at, time_limit_seconds, config, easa_subjects(name, short)',
      )
      .eq('student_id', user.id)
      .is('ended_at', null)
      .is('deleted_at', null)
      .in('mode', ['mock_exam', 'vfr_rt_exam'])
      .order('started_at', { ascending: false })
      // Deliberate bound; see MAX_ACTIVE_EXAM_SESSIONS.
      .limit(MAX_ACTIVE_EXAM_SESSIONS)

    if (error) {
      console.error('[getActiveExamSession] Query error:', error.message)
      return { success: false, error: 'Failed to fetch active exam sessions.' }
    }

    const sessions: ActiveExamSession[] = []
    const orphanedSessionIds: string[] = []
    const expiredSessionIds: string[] = []
    for (const row of data ?? []) {
      const result = await classifyActiveExamRow(supabase, row)
      if (result.kind === 'failed') {
        return { success: false, error: 'Failed to fetch active exam sessions.' }
      }
      if (result.kind === 'session') sessions.push(result.session)
      else if (result.kind === 'orphaned') orphanedSessionIds.push(row.id)
      else if (result.kind === 'expired') expiredSessionIds.push(row.id)
    }

    return { success: true, sessions, orphanedSessionIds, expiredSessionIds }
  } catch (err) {
    console.error('[getActiveExamSession] Uncaught error:', err)
    return { success: false, error: 'Something went wrong. Please try again.' }
  }
}
