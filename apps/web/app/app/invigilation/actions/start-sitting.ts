'use server'

import { ExamSittingIdSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import {
  firstRow,
  revalidateSitting,
  sittingFailure,
} from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'
import { requireStaff } from '@/lib/auth/require-staff'

export async function startSitting(
  input: unknown,
): Promise<{ success: true } | { success: false; error: string }> {
  const parsed = ExamSittingIdSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { sittingId } = parsed.data
  const { data, error } = await supabase.rpc('start_exam_sitting', { p_sitting_id: sittingId })
  if (error) return sittingFailure(error.message, 'Failed to start sitting')
  if (!firstRow(data)) return { success: false, error: 'Failed to start sitting' }
  revalidateSitting(sittingId)
  revalidatePath('/app/invigilation')
  revalidatePath(`/app/invigilation/${sittingId}`)
  return { success: true }
}
