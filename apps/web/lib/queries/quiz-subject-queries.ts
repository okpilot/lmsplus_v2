import { createServerSupabaseClient } from '@repo/db/server'
import { cache } from 'react'
import type { SubjectOption, TopicWithSubtopics } from './quiz-query-types'
import { fetchActiveQuestionCounts, getActiveQuestionCounts } from './quiz-question-counts'
import { buildTopicTree } from './quiz-topic-trees'

type SubjectRow = { id: string; code: string; name: string; short: string; sort_order: number }
type TopicRow = { id: string; code: string; name: string; sort_order: number }
type SubtopicRow = { id: string; code: string; name: string; sort_order: number; topic_id: string }

// Wrapped in React `cache()` for per-request memoization: SubjectsSection
// (New Quiz form) calls this on /quiz render; cache() ensures a single DB round-trip
// per request. cache() is request-scoped — a no-op outside an RSC render, so unit
// tests that call it directly are unaffected — and transparent to all callers (no args).
export const getSubjectsWithCounts = cache(async (): Promise<SubjectOption[]> => {
  const supabase = await createServerSupabaseClient()

  // Both reads throw.
  const [subjectsRes, countsData] = await Promise.all([
    supabase
      .from('easa_subjects')
      .select('id, code, name, short, sort_order')
      .is('deleted_at', null)
      .order('sort_order'),
    getActiveQuestionCounts(),
  ])

  if (subjectsRes.error) {
    throw new Error(`Failed to fetch subjects: ${subjectsRes.error.message}`)
  }

  const subjects = (subjectsRes.data ?? []) as SubjectRow[]
  if (!subjects.length) return []

  const countMap = new Map<string, number>()
  for (const row of countsData) {
    countMap.set(row.subject_id, (countMap.get(row.subject_id) ?? 0) + Number(row.n))
  }

  // The `code !== 'RT'` filter below is picker-only BY DESIGN (R1.3), and R1.4 requires it
  // stay a SINGLE centralized filter. One sibling: getMockExamSubjects (exam-subjects.ts), because
  // the VFR RT exam is started only from /app/vfr-rt. RT is
  // deliberately still listed by dashboard.ts and progress.ts; that asymmetry reads like a
  // parity gap and is not one. KPI consequences accepted (2026-08-11): VFR RT is a required part
  // of the Slovenia PPL(A) path, so an unpractised RT subject is a real gap; weakestSubject
  // normally reads RT, examReadyStudents reads 0 until RT is practised, and avgMastery falls.
  // (R1.3/R1.4: `git show 417b825a:.spec-workflow/specs/vfr-rt-training/design.md`)
  return subjects
    .map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      short: s.short,
      questionCount: countMap.get(s.id) ?? 0,
    }))
    .filter((s) => s.questionCount > 0) // hide zero-count subjects
    .filter((s) => s.code !== 'RT') // picker-only — see the note above
})

export async function getTopicsWithSubtopics(subjectId: string): Promise<TopicWithSubtopics[]> {
  const supabase = await createServerSupabaseClient()

  const topicsRes = await supabase
    .from('easa_topics')
    .select('id, code, name, sort_order')
    .eq('subject_id', subjectId)
    .is('deleted_at', null)
    .order('sort_order')

  if (topicsRes.error) {
    throw new Error(`Failed to fetch topics: ${topicsRes.error.message}`, {
      cause: topicsRes.error,
    })
  }

  const topics = (topicsRes.data ?? []) as TopicRow[]
  if (!topics.length) return []

  const topicIds = topics.map((t) => t.id)

  const [subtopicsRes, countsData] = await Promise.all([
    supabase
      .from('easa_subtopics')
      .select('id, code, name, sort_order, topic_id')
      .in('topic_id', topicIds)
      .is('deleted_at', null)
      .order('sort_order'),
    fetchActiveQuestionCounts(supabase),
  ])

  if (subtopicsRes.error) {
    throw new Error(`Failed to fetch subtopics: ${subtopicsRes.error.message}`, {
      cause: subtopicsRes.error,
    })
  }

  const subtopics = (subtopicsRes.data ?? []) as SubtopicRow[]
  return buildTopicTree({ topics, subtopics, counts: countsData, subjectId })
}
