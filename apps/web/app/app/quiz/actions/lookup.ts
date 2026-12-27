'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import * as Sentry from '@sentry/nextjs'
import { z } from 'zod'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { type FilteredCounts, sumFilteredCountRows } from '@/lib/queries/discovery-counts'

const FilteredCountSchema = z.object({
  subjectId: z.uuid(),
  topicIds: z.array(z.uuid()).max(500).optional(),
  subtopicIds: z.array(z.uuid()).max(500).optional(),
  filters: z
    .array(z.enum(['all', 'unseen', 'incorrect', 'flagged']))
    .max(4)
    .default(['all']),
  calcMode: z.enum(['all', 'only', 'exclude']).default('all'),
  imageMode: z.enum(['all', 'only', 'exclude']).default('all'),
  questionType: z.enum(['multiple_choice']).optional(),
})

export type FilteredCountResult = FilteredCounts & { error?: 'auth' | 'failed' }

const FAILED: FilteredCountResult = { count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' }

async function countFromRpc(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  p: z.infer<typeof FilteredCountSchema>,
): Promise<FilteredCountResult> {
  // Both id lists null: the whole subject. An empty list matches nothing.
  const { data, error } = await supabase.rpc('get_filtered_question_counts', {
    p_subject_id: p.subjectId,
    p_topic_ids: p.topicIds ?? null,
    p_subtopic_ids: p.subtopicIds ?? null,
    p_filters: p.filters.filter((f) => f !== 'all'),
    p_calc_mode: p.calcMode,
    p_has_image: p.imageMode,
    p_question_type: p.questionType,
  })
  if (error) {
    console.error('[getFilteredCount] get_filtered_question_counts error:', error.message)
    Sentry.captureException(
      new Error(`[getFilteredCount] get_filtered_question_counts error: ${error.message}`),
    )
    return FAILED
  }
  if (!Array.isArray(data)) {
    console.error('[getFilteredCount] get_filtered_question_counts returned non-array data')
    Sentry.captureException(new Error('get_filtered_question_counts returned non-array data'))
    return FAILED
  }
  return sumFilteredCountRows(data)
}

export async function getFilteredCount(input: unknown): Promise<FilteredCountResult> {
  const supabase = await createServerSupabaseClient()
  if (!(await verifySessionUser(supabase))) return { ...FAILED, error: 'auth' }

  let parsed: z.infer<typeof FilteredCountSchema>
  try {
    parsed = FilteredCountSchema.parse(input)
  } catch {
    console.error('[getFilteredCount] Invalid input')
    return FAILED
  }
  return countFromRpc(supabase, parsed)
}
