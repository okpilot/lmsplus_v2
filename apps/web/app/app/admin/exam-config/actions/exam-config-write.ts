import type { ActionResult } from '@/lib/action-result'
import { examConfigWriteError } from './exam-config-in-use'
import type { AdminClient } from './exam-config-readiness'

type Distribution = { topic_id: string; subtopic_id: string | null; question_count: number }

export type ExamConfigPayload = {
  subjectId: string
  enabled: boolean
  totalQuestions: number
  timeLimitSeconds: number
  passMark: number
  distributions: Distribution[]
}

/** Calls `upsert_exam_config`; maps its errors to user-facing text. */
export async function writeExamConfig(
  supabase: AdminClient,
  payload: ExamConfigPayload,
): Promise<ActionResult> {
  const { data, error } = await supabase.rpc('upsert_exam_config', {
    p_subject_id: payload.subjectId,
    p_enabled: payload.enabled,
    p_total_questions: payload.totalQuestions,
    p_time_limit_seconds: payload.timeLimitSeconds,
    p_pass_mark: payload.passMark,
    p_distributions: payload.distributions,
  })

  if (error) {
    console.error('[examConfigWrite] RPC error:', error.message)
    return {
      success: false,
      error: examConfigWriteError(error.message, 'Failed to save exam configuration'),
    }
  }
  if (!data) {
    console.error('[examConfigWrite] RPC returned no config_id')
    return { success: false, error: 'Failed to save exam configuration' }
  }
  return { success: true }
}

/** Changes only `enabled` and `updated_at` of the active row. */
export async function applyEnabled(
  supabase: AdminClient,
  target: { organizationId: string; subjectId: string; enabled: boolean },
): Promise<ActionResult> {
  const { organizationId, subjectId, enabled } = target
  const { data, error } = await supabase
    .from('exam_configs')
    .update({
      enabled,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', organizationId)
    .eq('subject_id', subjectId)
    .is('deleted_at', null)
    .select('id')

  if (error) {
    console.error('[examConfigWrite] Update error:', error.message)
    return {
      success: false,
      error: examConfigWriteError(error.message, 'Failed to update exam status'),
    }
  }
  if (!data?.length) {
    return { success: false, error: 'Config not found' }
  }
  return { success: true }
}
