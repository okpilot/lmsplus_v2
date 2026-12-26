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
 * The topic trees and Discovery counts of the subjects in the picker, so the setup form can show
 * them without a request. A failed read stays empty and the form uses the per-subject actions.
 * `report: false` stops a second Sentry report: `SubjectsSection` reports the subjects read, and
 * `fetchDiscoveryRows` its own failure. Any other failure of the counts is only logged.
 * No argument and `cache()`, so that the warm-up of the page and `SubjectsSection` share one call.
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
