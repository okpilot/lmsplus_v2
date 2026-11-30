'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { MAX_ACTIVE_EXAM_SESSIONS } from '@/app/app/quiz/actions/_overdue-helpers'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import {
  type ActiveInternalExamSession,
  AUTO_COMPLETE_FAILED,
  classifyActiveRow,
  loadOrgId,
} from './_active-session-row'

export type { ActiveInternalExamSession }

export type GetActiveInternalExamSessionResult =
  | {
      success: true
      sessions: ActiveInternalExamSession[]
      orphanedSessionIds: string[]
      expiredSessionIds: string[]
    }
  | { success: false; error: string }

const COLUMNS =
  'id, subject_id, started_at, time_limit_seconds, extra_seconds, config, easa_subjects(name, short)'
const FETCH_FAILED = 'Failed to fetch active internal exam sessions.'

export async function getActiveInternalExamSession(): Promise<GetActiveInternalExamSessionResult> {
  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return { success: false, error: 'Not authenticated' }
    const orgId = await loadOrgId(supabase, user.id)
    if (orgId === null) return { success: false, error: 'Not authenticated' }
    if (orgId instanceof Error) return { success: false, error: orgId.message }

    const { data, error } = await supabase
      .from('quiz_sessions')
      .select(COLUMNS)
      .eq('student_id', user.id)
      .eq('organization_id', orgId)
      .is('ended_at', null)
      .is('deleted_at', null)
      .eq('mode', 'internal_exam')
      .order('started_at', { ascending: false })
      // Deliberate bound; see MAX_ACTIVE_EXAM_SESSIONS.
      .limit(MAX_ACTIVE_EXAM_SESSIONS)
    if (error) {
      console.error('[getActiveInternalExamSession] Query error:', error.message)
      return { success: false, error: FETCH_FAILED }
    }

    const sessions: ActiveInternalExamSession[] = []
    const orphanedSessionIds: string[] = []
    const expiredSessionIds: string[] = []
    for (const row of data ?? []) {
      const c = await classifyActiveRow(supabase, row)
      if (c.kind === 'session') sessions.push(c.session)
      else if (c.kind === 'expired') expiredSessionIds.push(row.id)
      else {
        if (c.reason !== AUTO_COMPLETE_FAILED) {
          console.error(`[getActiveInternalExamSession] Skipping row (${c.reason}):`, row.id)
        }
        orphanedSessionIds.push(row.id)
      }
    }
    return { success: true, sessions, orphanedSessionIds, expiredSessionIds }
  } catch (err) {
    console.error('[getActiveInternalExamSession] Uncaught error:', err)
    return { success: false, error: 'Something went wrong. Please try again.' }
  }
}
