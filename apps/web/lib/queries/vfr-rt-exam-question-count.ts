import { createServerSupabaseClient } from '@repo/db/server'
import {
  DEFAULT_PART1_COUNT,
  DEFAULT_PART2_COUNT,
  DEFAULT_PART3_TOPIC,
  readPartCount,
  readPartTopic,
  VFR_RT_P3_PER_SUBTOPIC,
} from '@/lib/vfr-rt/parts-config'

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

  const parts: unknown = config.parts_config
  const p1 = readPartCount(parts, 'part1', DEFAULT_PART1_COUNT)
  const p2 = readPartCount(parts, 'part2', DEFAULT_PART2_COUNT)
  const topicCode = readPartTopic(parts, 'part3', DEFAULT_PART3_TOPIC)
  if (!p1.ok || !p2.ok || !topicCode.ok) return null

  const subtopicCount = await countPart3Subtopics(subjectId, topicCode.value)
  if (subtopicCount === null || subtopicCount === 0) return null
  return p1.value + p2.value + VFR_RT_P3_PER_SUBTOPIC * subtopicCount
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
