'use server'

import { UpsertExamConfigSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/lib/action-result'
import { requireAdmin } from '@/lib/auth/require-admin'
import { VFR_RT_SUBJECT_CODE } from '@/lib/vfr-rt/parts-config'
import { getSubjectCode } from './exam-config-subject'
import { writeExamConfig } from './exam-config-write'

export async function upsertExamConfig(input: unknown): Promise<ActionResult> {
  const parsed = UpsertExamConfigSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }

  const { supabase } = await requireAdmin()
  const { subjectId, enabled, totalQuestions, timeLimitSeconds, passMark, distributions } =
    parsed.data

  const subject = await getSubjectCode(supabase, subjectId)
  if (!subject.ok) return { success: false, error: 'Failed to save exam configuration' }
  if (subject.code === VFR_RT_SUBJECT_CODE) {
    return { success: false, error: 'VFR RT exam settings are fixed. Use the VFR RT form.' }
  }

  const result = await writeExamConfig(supabase, {
    subjectId,
    enabled,
    totalQuestions,
    timeLimitSeconds,
    passMark,
    distributions: distributions.map((d) => ({
      topic_id: d.topicId,
      subtopic_id: d.subtopicId ?? null,
      question_count: d.questionCount,
    })),
  })
  if (!result.success) return result

  revalidatePath('/app/admin/exam-config')
  return { success: true }
}
