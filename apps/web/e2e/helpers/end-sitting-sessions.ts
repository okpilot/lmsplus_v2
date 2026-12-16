import { expect } from '@playwright/test'
import { getAdminClient } from './supabase'

/** Ends every session consumed by a code of the sitting, as the student finishing would. */
export async function endSittingSessions(sittingId: string) {
  const admin = getAdminClient()
  const entries = await admin.from('exam_sitting_entries').select('id').eq('sitting_id', sittingId)
  expect(entries.error).toBeNull()
  const codes = await admin
    .from('internal_exam_codes')
    .select('consumed_session_id')
    .in(
      'sitting_entry_id',
      (entries.data ?? []).map((e) => e.id),
    )
    .not('consumed_session_id', 'is', null)
  expect(codes.error).toBeNull()
  const ids = (codes.data ?? []).map((c) => c.consumed_session_id as string)
  expect(ids.length).toBeGreaterThan(0)
  const ended = await admin
    .from('quiz_sessions')
    .update({ ended_at: new Date().toISOString() })
    .in('id', ids)
  expect(ended.error).toBeNull()
}
