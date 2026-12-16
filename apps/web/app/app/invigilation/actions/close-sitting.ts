'use server'

import { ExamSittingIdSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import {
  firstRow,
  num,
  revalidateSitting,
  type SittingActionResult,
  sittingFailure,
} from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'
import { requireStaff } from '@/lib/auth/require-staff'

type Data = { codesVoided: number; absentCount: number }

function revalidateAll(sittingId: string) {
  revalidateSitting(sittingId)
  revalidatePath('/app/invigilation')
  revalidatePath(`/app/invigilation/${sittingId}`)
}

export async function closeSitting(input: unknown): Promise<SittingActionResult<Data>> {
  const parsed = ExamSittingIdSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { supabase } = await requireStaff()
  const { sittingId } = parsed.data
  const { data, error } = await supabase.rpc('close_exam_sitting', { p_sitting_id: sittingId })
  if (error) {
    if (error.message === 'attempts_running') revalidateAll(sittingId)
    return sittingFailure(error.message, 'Failed to close sitting')
  }
  const row = firstRow(data)
  if (!row) return { success: false, error: 'Failed to close sitting' }
  revalidateAll(sittingId)
  return {
    success: true,
    codesVoided: num(row, 'codes_voided'),
    absentCount: num(row, 'absent_count'),
  }
}
