'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import * as Sentry from '@sentry/nextjs'
import { unstable_rethrow } from 'next/navigation'
import { z } from 'zod'
import { requireAuthUser } from '@/lib/auth/require-auth-user'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { type FilteredCounts, sumFilteredCountRows } from '@/lib/queries/discovery-counts'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { getTopicsWithSubtopics } from '@/lib/queries/quiz-subject-queries'

const IdSchema = z.uuid()

export async function fetchTopicsWithSubtopics(raw: unknown): Promise<TopicWithSubtopics[] | null> {
  await requireAuthUser()
  let id: string
  try {
    id = IdSchema.parse(raw)
  } catch {
    console.error('[fetchTopicsWithSubtopics] Invalid input')
    return []
  }
  try {
    return await getTopicsWithSubtopics(id)
  } catch (error) {
    unstable_rethrow(error)
    console.error('[fetchTopicsWithSubtopics] query error:', error)
    Sentry.captureException(error)
    return null
  }
}

const FilteredCountSchema = z.object({
  subjectId: z.uuid(),
  topicIds: z.array(z.uuid()).optional(),
  subtopicIds: z.array(z.uuid()).optional(),
  filters: z.array(z.enum(['all', 'unseen', 'incorrect', 'flagged'])).default(['all']),
  calcMode: z.enum(['all', 'only', 'exclude']).default('all'),
  imageMode: z.enum(['all', 'only', 'exclude']).default('all'),
  // Study/Discovery counts only multiple_choice questions so the slider max /
  // Start-button / count badge match the MC-only fetch (startStudy). Omitted on
  // the quiz/exam count paths → omitted = no type restriction (#1008).
  questionType: z.enum(['multiple_choice']).optional(),
})

export type FilteredCountResult = FilteredCounts & { error?: 'auth' | 'failed' }

const FAILED: FilteredCountResult = { count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' }

async function countFromRpc(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  p: z.infer<typeof FilteredCountSchema>,
): Promise<FilteredCountResult> {
  // undefined → null to RPC = unconstrained (whole subject pool); [] → empty array = match nothing (topic_id = ANY('{}') is always false).
  // p_calc_mode / p_has_image are literal enums the RPC reads directly ('all' = unrestricted via CASE ELSE) — pass them through without stripping.
  // p_question_type: 'multiple_choice' on the Study/Discovery path, omitted (SQL DEFAULT NULL, no restriction) on the quiz/exam paths (#1008).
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
