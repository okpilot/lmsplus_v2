import { createServerSupabaseClient } from '@repo/db/server'
import { resolveVfrRtParts, VFR_RT_P3_PER_SUBTOPIC } from '@/lib/vfr-rt/parts-config'

/**
 * Total questions start_vfr_rt_exam_session will draw for a fully-stocked pool:
 * part1 + part2 + 2 per Part 3 subtopic. Null when the exam cannot start or a
 * query fails (logged); callers hide the figure.
 */
export async function getVfrRtExamQuestionCount(subjectId: string): Promise<number | null> {
  const supabase = await createServerSupabaseClient()

  const { data: config, error: configError } = await supabase
    .from('exam_configs')
    .select('parts_config')
    .eq('subject_id', subjectId)
    .eq('enabled', true)
    .is('deleted_at', null)
    .maybeSingle()
  if (configError) {
    console.error('[getVfrRtExamQuestionCount] Config query error:', configError.message)
    return null
  }
  if (!config) return null

  const parts = resolveVfrRtParts(config.parts_config)
  if (!parts) return null

  const subtopicCount = await countPart3Subtopics(subjectId, parts.p3TopicCode)
  if (subtopicCount === null || subtopicCount === 0) return null
  return parts.p1.need + parts.p2.need + VFR_RT_P3_PER_SUBTOPIC * subtopicCount
}

async function countPart3Subtopics(subjectId: string, topicCode: string): Promise<number | null> {
  const supabase = await createServerSupabaseClient()

  const { data: topic, error: topicError } = await supabase
    .from('easa_topics')
    .select('id')
    .eq('subject_id', subjectId)
    .eq('code', topicCode)
    .is('deleted_at', null)
    .maybeSingle()
  if (topicError) {
    console.error('[getVfrRtExamQuestionCount] Topic query error:', topicError.message)
    return null
  }
  if (!topic) return null

  const { count, error: countError } = await supabase
    .from('easa_subtopics')
    .select('id', { count: 'exact', head: true })
    .eq('topic_id', topic.id)
    .is('deleted_at', null)
  if (countError) {
    console.error('[getVfrRtExamQuestionCount] Subtopic count error:', countError.message)
    return null
  }
  return count ?? 0
}
