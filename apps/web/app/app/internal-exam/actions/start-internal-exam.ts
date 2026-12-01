'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import { blockedFlag, type WithBlocked } from '@/app/app/quiz/actions/_blocked-start'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { matchRpcError } from '@/lib/rpc-error-match'
import { DECLARATION_VERSION } from '../_utils/declaration'
import { START_INTERNAL_EXAM_ERROR_MESSAGES } from './_error-messages'

const StartInternalExamInput = z.object({
  code: z.string().min(1).max(64),
  declarationVersion: z.enum(DECLARATION_VERSION).optional(),
})

const RpcRowSchema = z.object({
  session_id: z.uuid(),
  question_ids: z.array(z.uuid()),
  time_limit_seconds: z.number().int().positive(),
  pass_mark: z.number().int().min(1).max(100),
  started_at: z.string(),
})

type RpcRow = z.infer<typeof RpcRowSchema>

export type StartInternalExamResult = WithBlocked<
  | {
      success: true
      sessionId: string
      questionIds: string[]
      timeLimitSeconds: number
      passMark: number
      startedAt: string
    }
  | { success: false; error: string }
>

function mapRpcError(message: string): string {
  return (
    matchRpcError(message, START_INTERNAL_EXAM_ERROR_MESSAGES) ?? 'Failed to start internal exam.'
  )
}

export async function startInternalExam(raw: unknown): Promise<StartInternalExamResult> {
  try {
    const supabase = await createServerSupabaseClient()
    if (!(await verifySessionUser(supabase))) return { success: false, error: 'Not authenticated' }

    const parsed = StartInternalExamInput.safeParse(raw)
    if (!parsed.success) {
      console.error('[startInternalExam] Invalid input')
      return { success: false, error: 'Invalid input' }
    }

    const { data, error } = await supabase.rpc('start_internal_exam_session', {
      p_code: parsed.data.code,
      p_declaration_version: parsed.data.declarationVersion,
    })

    if (error) {
      console.error('[startInternalExam] RPC error:', error.message)
      return { success: false, error: mapRpcError(error.message), ...blockedFlag(error.message) }
    }

    const row: unknown = Array.isArray(data) ? data[0] : data
    const rowParsed = RpcRowSchema.safeParse(row)
    if (!rowParsed.success) {
      const failedFields = rowParsed.error.issues.map((i) => i.path.join('.'))
      console.error('[startInternalExam] Invalid RPC payload, fields:', failedFields)
      return { success: false, error: 'Failed to start internal exam.' }
    }

    const result: RpcRow = rowParsed.data
    return {
      success: true,
      sessionId: result.session_id,
      questionIds: result.question_ids,
      timeLimitSeconds: result.time_limit_seconds,
      passMark: result.pass_mark,
      startedAt: result.started_at,
    }
  } catch (err) {
    console.error('[startInternalExam] Uncaught error:', err)
    return { success: false, error: 'Something went wrong. Please try again.' }
  }
}
