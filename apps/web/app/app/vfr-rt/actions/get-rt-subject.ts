import { createServerSupabaseClient } from '@repo/db/server'
import { requireAuthUser } from '@/lib/auth/require-auth-user'
import type { SubjectOption, TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { getVfrRtExamQuestionCount } from '@/lib/queries/vfr-rt-exam-question-count'
import { fetchExamSubjectsOrEmpty, fetchTopicsOrNull } from './rt-subject-reads'

export type RtSubjectData = {
  id: string
  // Synthetic single-subject option for the reused quiz config machinery. Its `id`
  // equals the RT subject uuid — the session handoff derives subjectName/subjectCode
  // from it. Built here (data layer) so the RSC stays pure composition.
  subjects: SubjectOption[]
  topics: TopicWithSubtopics[]
  // true when the topics read failed (topics is then []); distinct from a subject with no topics.
  topicsFailed: boolean
  // available: the student's org has an enabled exam_config for RT (a failed exam-config read → false).
  // questionCount: total questions the exam will draw; null when unavailable or not derivable.
  exam: { available: boolean; questionCount: number | null }
}

/** Resolves the RT subject id; null when RLS hides it (the student is not enrolled in VFR RT).
 * Throws on failure (page-critical); logs the raw DB error and throws a generic message
 * (code-style §5 — never embed Postgres error strings, which can leak schema detail). */
async function fetchRtSubjectId(): Promise<string | null> {
  const supabase = await createServerSupabaseClient()
  const { data: subject, error } = await supabase
    .from('easa_subjects')
    .select('id')
    .eq('code', 'RT')
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[getRtSubjectData] Subject lookup failed:', error.message)
    throw new Error('Failed to load VFR RT subject')
  }
  return subject?.id ?? null
}

/**
 * Loads the RT subject id and its topics/subtopics server-side, so the RSC
 * (VfrRtSetup) can seed the reused quiz topic-tree hook with initial state
 * instead of a client mount-time fetch. Throws on subject-lookup failure
 * (page-critical); returns null when the student is not enrolled in VFR RT; degrades to an empty topics list with `topicsFailed` on a topics-fetch
 * failure (non-critical — the form shows a retry alert).
 */
export async function getRtSubjectData(): Promise<RtSubjectData | null> {
  await requireAuthUser()
  const [id, examSubjects] = await Promise.all([fetchRtSubjectId(), fetchExamSubjectsOrEmpty()])
  if (id === null) return null
  const available = examSubjects.some((s) => s.id === id)
  const [topicsRead, questionCount] = await Promise.all([
    fetchTopicsOrNull(id),
    available ? getVfrRtExamQuestionCount(id) : null,
  ])
  const topics = topicsRead ?? []
  const subjects: SubjectOption[] = [
    {
      id,
      code: 'RT',
      name: 'VFR RT',
      short: 'RT',
      questionCount: topics.reduce((sum, t) => sum + t.questionCount, 0),
    },
  ]
  return {
    id,
    subjects,
    topics,
    topicsFailed: topicsRead === null,
    exam: { available, questionCount },
  }
}
