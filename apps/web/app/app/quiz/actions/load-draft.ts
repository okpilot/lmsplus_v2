'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import type { LoadDraftsResult } from '../types'
import { MAX_DRAFTS } from './draft-helpers'
import { rowToDraftData } from './load-draft-helpers'

export async function loadDrafts(): Promise<LoadDraftsResult> {
  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return { drafts: [] }

    const { data, error } = await supabase
      .from('quiz_drafts')
      .select('id, session_config, question_ids, answers, created_at')
      .eq('student_id', user.id)
      .order('updated_at', { ascending: false })
      // Deliberate bound matching the insert-time cap enforced by the enforce_draft_limit
      // trigger. Makes the read bound explicit instead of relying on PostgREST's implicit max_rows truncation.
      .limit(MAX_DRAFTS)

    if (error) {
      console.error('[loadDrafts] Query error:', error.message)
      return { drafts: [] }
    }

    return { drafts: (data ?? []).map(rowToDraftData) }
  } catch (err) {
    console.error('[loadDrafts] Uncaught error:', err)
    return { drafts: [] }
  }
}
