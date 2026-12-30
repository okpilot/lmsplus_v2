'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { resolveZeroRowWrite } from './_caller-active'
import { COMMENT_SELECT } from './comment-queries'
import { mapProgressRpcError, NOT_ACTIVE, SIGN_IN } from './progress-error-messages'

const CreateCommentSchema = z.object({
  questionId: z.uuid(),
  body: z.string().min(1).max(2000),
})
const DeleteCommentSchema = z.object({ commentId: z.uuid() })

export async function createComment(raw: unknown) {
  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return { success: false as const, error: SIGN_IN }

  let parsed: z.infer<typeof CreateCommentSchema>
  try {
    parsed = CreateCommentSchema.parse(raw)
  } catch {
    return { success: false as const, error: 'Invalid input' }
  }

  const { data, error } = await supabase
    .from('question_comments')
    .insert({ question_id: parsed.questionId, user_id: user.id, body: parsed.body })
    .select(COMMENT_SELECT)
    .single()

  if (error) {
    console.error('[createComment]', error.message)
    return {
      success: false as const,
      error: mapProgressRpcError(error.message, 'Failed to create comment'),
    }
  }
  return { success: true as const, comment: data }
}

type ServerSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

// Zero rows: comment already gone / not owned, or RLS refused a deactivated caller.
function commentNotDeletedResult(supabase: ServerSupabaseClient, userId: string) {
  return resolveZeroRowWrite(supabase, {
    userId,
    tag: 'deleteComment',
    whenActive: { success: false as const, error: 'Comment not found or not owned' },
    whenInactive: { success: false as const, error: NOT_ACTIVE },
    whenError: { success: false as const, error: 'Failed to delete comment' },
  })
}

export async function deleteComment(raw: unknown) {
  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return { success: false as const, error: SIGN_IN }

  let parsed: z.infer<typeof DeleteCommentSchema>
  try {
    parsed = DeleteCommentSchema.parse(raw)
  } catch {
    return { success: false as const, error: 'Invalid input' }
  }

  // RLS scopes delete to own comments + admin; select confirms a row was removed
  const { data, error } = await supabase
    .from('question_comments')
    .delete()
    .eq('id', parsed.commentId)
    .select('id')

  if (error) {
    console.error('[deleteComment]', error.message)
    return {
      success: false as const,
      error: mapProgressRpcError(error.message, 'Failed to delete comment'),
    }
  }
  if (!data?.length) return commentNotDeletedResult(supabase, user.id)
  return { success: true as const }
}
