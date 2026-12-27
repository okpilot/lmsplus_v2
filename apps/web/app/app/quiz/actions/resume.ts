'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { closePracticeSessionForDraft } from './draft-helpers'
import { mapResumeRpcError } from './resume-error-messages'
import { loadResumeContext, type ResumeContext } from './resume-helpers'
import { finishResume } from './resume-seed'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

const ResumeInput = z.object({ draftId: z.uuid() })

export type ResumeQuizResult =
  { success: true; sessionId: string; questionIds: string[] } | { success: false; error: string }

/**
 * Ends the original session first, because start_quiz_session refuses while that session is active
 * (a legacy draft can have an active one). If the start fails, the draft stays for a new try.
 */
async function startResumedSession(
  supabase: SupabaseClient,
  ctx: ResumeContext,
  userId: string,
): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> {
  await closePracticeSessionForDraft(supabase, ctx.oldSessionId, userId)

  const { data: newSessionId, error: rpcErr } = await supabase.rpc('start_quiz_session', {
    p_mode: ctx.mode,
    p_subject_id: ctx.subjectId,
    p_topic_id: ctx.topicId,
    p_question_ids: ctx.questionIds,
  })
  if (rpcErr || !newSessionId) {
    console.error('[resumeQuizSession] start RPC error:', rpcErr?.message ?? 'malformed RPC result')
    return { ok: false, error: mapResumeRpcError(rpcErr?.message) }
  }
  return { ok: true, sessionId: newSessionId }
}

export async function resumeQuizSession(raw: unknown): Promise<ResumeQuizResult> {
  try {
    const supabase = await createServerSupabaseClient()
    const user = await verifySessionUser(supabase)
    if (!user) return { success: false, error: 'Not authenticated' }

    const parsed = ResumeInput.safeParse(raw)
    if (!parsed.success) return { success: false, error: 'Invalid input' }

    const loaded = await loadResumeContext(supabase, parsed.data.draftId, user.id)
    if (!loaded.ok) return { success: false, error: loaded.error }
    const { ctx } = loaded

    const started = await startResumedSession(supabase, ctx, user.id)
    if (!started.ok) return { success: false, error: started.error }

    const ids = { draftId: parsed.data.draftId, userId: user.id, sessionId: started.sessionId }
    if (!(await finishResume(supabase, ids, ctx))) {
      return { success: false, error: 'Failed to resume this saved quiz. Please try again.' }
    }
    return { success: true, sessionId: started.sessionId, questionIds: ctx.questionIds }
  } catch (err) {
    console.error('[resumeQuizSession] Uncaught error:', err)
    return { success: false, error: 'Something went wrong. Please try again.' }
  }
}
