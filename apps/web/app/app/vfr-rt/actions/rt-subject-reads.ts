import * as Sentry from '@sentry/nextjs'
import { unstable_rethrow } from 'next/navigation'
import { getExamEnabledSubjects } from '@/lib/queries/exam-subjects'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { getTopicsWithSubtopics } from '@/lib/queries/quiz-subject-queries'

/** Non-critical: a topics-fetch failure is logged, reported to Sentry and returned as null (distinct from an empty list). */
export async function fetchTopicsOrNull(subjectId: string): Promise<TopicWithSubtopics[] | null> {
  try {
    return await getTopicsWithSubtopics(subjectId)
  } catch (e: unknown) {
    unstable_rethrow(e)
    console.error('[getRtSubjectData] Topics fetch failed:', e)
    Sentry.captureException(e)
    return null
  }
}

/** Non-critical: an exam-config read failure is logged, reported to Sentry and degrades to no exam-enabled subjects. */
export async function fetchExamSubjectsOrEmpty() {
  try {
    return await getExamEnabledSubjects()
  } catch (e: unknown) {
    unstable_rethrow(e)
    console.error('[getRtSubjectData] Exam configs fetch failed:', e)
    Sentry.captureException(e)
    return []
  }
}
