'use server'

import { SaveVfrRtExamConfigSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/lib/action-result'
import { requireAdmin } from '@/lib/auth/require-admin'
import { VFR_RT_EXAM_PASS_MARK } from '@/lib/constants/exam-modes'
import { VFR_RT_SUBJECT_CODE, VFR_RT_TIME_LIMIT_SECONDS } from '@/lib/vfr-rt/parts-config'
import { VFR_RT_TEXT } from '@/lib/vfr-rt/texts'
import { type AdminClient, checkVfrRtReadiness } from './exam-config-readiness'
import { getSubjectCode } from './exam-config-subject'
import { applyEnabled, writeExamConfig } from './exam-config-write'

const SAVE_FAILED = 'Failed to save exam configuration'

type Target = { organizationId: string; subjectId: string; enabled: boolean }

async function saveExisting(
  supabase: AdminClient,
  target: Target,
  partsConfig: unknown,
): Promise<ActionResult> {
  if (target.enabled) {
    const ready = await checkVfrRtReadiness(supabase, { ...target, partsConfig })
    if (!ready.ok) return { success: false, error: ready.error }
  }
  return applyEnabled(supabase, target)
}

async function createRow(supabase: AdminClient, target: Target): Promise<ActionResult> {
  if (!target.enabled) return { success: false, error: VFR_RT_TEXT.noRowToTurnOff }
  const ready = await checkVfrRtReadiness(supabase, { ...target, partsConfig: {} })
  if (!ready.ok) return { success: false, error: ready.error }
  return writeExamConfig(supabase, {
    subjectId: target.subjectId,
    enabled: true,
    totalQuestions: ready.total,
    timeLimitSeconds: VFR_RT_TIME_LIMIT_SECONDS,
    passMark: VFR_RT_EXAM_PASS_MARK,
    distributions: [],
  })
}

export async function saveVfrRtExamConfig(input: unknown): Promise<ActionResult> {
  const parsed = SaveVfrRtExamConfigSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }

  const { supabase, organizationId } = await requireAdmin()
  const { subjectId, enabled } = parsed.data

  const subject = await getSubjectCode(supabase, subjectId)
  if (!subject.ok) return { success: false, error: SAVE_FAILED }
  if (subject.code !== VFR_RT_SUBJECT_CODE) return { success: false, error: 'Invalid input' }

  const { data: row, error } = await supabase
    .from('exam_configs')
    .select('id, parts_config')
    .eq('organization_id', organizationId)
    .eq('subject_id', subjectId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[saveVfrRtExamConfig] Config read error:', error.message)
    return { success: false, error: SAVE_FAILED }
  }

  const target = { organizationId, subjectId, enabled }
  const result = row
    ? await saveExisting(supabase, target, row.parts_config)
    : await createRow(supabase, target)
  if (!result.success) return result

  revalidatePath('/app/admin/exam-config')
  return { success: true }
}
