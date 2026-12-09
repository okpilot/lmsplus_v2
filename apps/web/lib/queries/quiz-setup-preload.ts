import * as Sentry from '@sentry/nextjs'
import { unstable_rethrow } from 'next/navigation'
import { cache } from 'react'
import type { QuizSetupPreload } from '@/app/app/quiz/types'
import { getDiscoveryCounts } from './discovery-counts'
import { getSubjectsWithCounts } from './quiz-subject-queries'
import { getAllTopicTrees } from './quiz-topic-trees'

/**
 * Runs one preload read; a failure is logged, reported to Sentry unless `report` is false,
 * and degrades to `opts.fallback`. A Next control-flow error is rethrown.
 */
async function settle<T>(
  label: string,
  read: () => Promise<T>,
  opts: { fallback: T; report?: boolean },
): Promise<T> {
  try {
    return await read()
  } catch (err) {
    unstable_rethrow(err)
    console.error(`[quizSetupPreload] ${label} failed:`, err)
    if (opts.report !== false) Sentry.captureException(err)
    return opts.fallback
  }
}

function pick<T>(source: Record<string, T>, ids: ReadonlySet<string>): Record<string, T> {
  return Object.fromEntries(Object.entries(source).filter(([id]) => ids.has(id)))
}

/**
 * Everything the setup form can show without a request: topic trees and Discovery counts
 * of the subjects the picker lists. A failed read is logged and left empty, so the form falls
 * back to the per-subject actions. The topic-tree read is reported here; the subjects read by
 * `SubjectsSection`; the counts read reports nothing here (it rejects only with the subjects or
 * topic-tree error; a failed `get_discovery_counts` read is reported in `fetchDiscoveryRows`).
 * Argument-free and `cache()`d so the page's warm-up and `SubjectsSection` share one invocation.
 * Rejects only with a Next control-flow error.
 */
export const loadQuizSetupPreload = cache(async (): Promise<QuizSetupPreload> => {
  const [subjects, trees, counts] = await Promise.all([
    settle('subjects', getSubjectsWithCounts, { fallback: [], report: false }),
    settle('topic trees', getAllTopicTrees, { fallback: {} }),
    settle('counts', getDiscoveryCounts, { fallback: {}, report: false }),
  ])
  const ids = new Set(subjects.map((s) => s.id))
  return { topicsBySubject: pick(trees, ids), discoveryCounts: counts }
})
