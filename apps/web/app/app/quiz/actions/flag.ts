'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { applyFlagState, findActiveInternalExamSession, lookupActiveFlag } from './_flag-guard'
import { SIGN_IN } from './progress-error-messages'

const ToggleFlagSchema = z.object({ questionId: z.uuid(), flagged: z.boolean().optional() })
const GetFlaggedIdsSchema = z.object({ questionIds: z.array(z.uuid()).max(500) })

const TOGGLE_FAILED = 'Failed to toggle flag'

type FlagResult = { success: true; flagged: boolean } | { success: false; error: string }
type GetFlaggedResult = { success: true; flaggedIds: string[] } | { success: false; error: string }

export async function toggleFlag(raw: unknown): Promise<FlagResult> {
  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return { success: false, error: SIGN_IN }

  let parsed: z.infer<typeof ToggleFlagSchema>
  try {
    parsed = ToggleFlagSchema.parse(raw)
  } catch {
    return { success: false, error: 'Invalid input' }
  }
  const { questionId, flagged } = parsed

  // Independent reads run together; the exam gate is evaluated first, so an active exam
  // never reaches a write.
  const [examGuard, lookup] = await Promise.all([
    findActiveInternalExamSession(supabase, user.id),
    lookupActiveFlag(supabase, user.id, questionId),
  ])
  if (examGuard.dbError) return { success: false, error: examGuard.refusal ?? TOGGLE_FAILED }
  if (examGuard.active) {
    console.error('[toggleFlag] Rejected flag during active internal_exam for user', user.id)
    return { success: false, error: 'cannot_flag_internal_exam' }
  }

  if ('error' in lookup) return { success: false, error: lookup.refusal ?? TOGGLE_FAILED }

  return applyFlagState(supabase, {
    userId: user.id,
    questionId,
    current: lookup.flagged,
    desired: flagged,
  })
}

export async function getFlaggedIds(raw: unknown): Promise<GetFlaggedResult> {
  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return { success: true, flaggedIds: [] }

  let parsed: z.infer<typeof GetFlaggedIdsSchema>
  try {
    parsed = GetFlaggedIdsSchema.parse(raw)
  } catch {
    return { success: false, error: 'Invalid input' }
  }

  const { data, error } = await supabase
    .from('active_flagged_questions')
    .select('question_id')
    .eq('student_id', user.id)
    .in('question_id', parsed.questionIds)

  if (error) {
    console.error('[getFlaggedIds] Query error:', error.message)
    return { success: false, error: 'Failed to fetch flags' }
  }

  // View columns typed nullable (Postgres artifact); safe to cast — underlying table has NOT NULL constraints.
  const flaggedIds = data.map((r) => r.question_id as string)
  return { success: true, flaggedIds }
}
