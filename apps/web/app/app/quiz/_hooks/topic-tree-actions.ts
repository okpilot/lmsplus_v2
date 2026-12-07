import * as Sentry from '@sentry/nextjs'
import { unstable_rethrow } from 'next/navigation'
import type { RefObject } from 'react'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { isStaleDeploymentError, reloadOnceForStaleDeployment } from '@/lib/stale-deployment'
import { fetchTopicsWithSubtopics } from '../actions/lookup'
import {
  collectSubtopicIds,
  computeSelectAll,
  computeToggleSubtopic,
  computeToggleTopic,
} from './topic-tree-helpers'

type TopicTreeActionDeps = {
  topics: TopicWithSubtopics[]
  checkedTopics: Set<string>
  checkedSubtopics: Set<string>
  allSelected: boolean
  setTopics: (t: TopicWithSubtopics[]) => void
  setCheckedTopics: (s: Set<string>) => void
  setCheckedSubtopics: (s: Set<string>) => void
  setLoading: (v: boolean) => void
  setTopicsFailed: (v: boolean) => void
  generation: RefObject<number>
  startTransition: (callback: () => Promise<void> | void) => void
}

type SettleDeps = Pick<
  TopicTreeActionDeps,
  | 'setTopics'
  | 'setCheckedTopics'
  | 'setCheckedSubtopics'
  | 'setLoading'
  | 'setTopicsFailed'
  | 'generation'
>

/** Fetches a subject's topics and applies the outcome unless a newer load or reset superseded it. Post-await updates are deliberately not nested in `startTransition` (a pending async transition holds back later transition updates). */
async function settleLoad(subjectId: string, gen: number, deps: SettleDeps) {
  let result: TopicWithSubtopics[] | null
  try {
    result = await fetchTopicsWithSubtopics(subjectId)
  } catch (error) {
    unstable_rethrow(error)
    if (gen !== deps.generation.current) return
    if (isStaleDeploymentError(error) && reloadOnceForStaleDeployment()) return
    console.error('[loadTopics] topics fetch rejected:', error)
    Sentry.captureException(error)
    result = null
  }
  if (gen !== deps.generation.current) return
  deps.setLoading(false)
  if (result === null) {
    deps.setTopicsFailed(true)
    deps.setTopics([])
    deps.setCheckedTopics(new Set())
    deps.setCheckedSubtopics(new Set())
    return
  }
  deps.setTopicsFailed(false)
  deps.setTopics(result)
  deps.setCheckedTopics(new Set(result.map((t) => t.id)))
  deps.setCheckedSubtopics(new Set(collectSubtopicIds(result)))
}

/** Check/uncheck actions over the loaded tree. */
function createSelectionActions(deps: TopicTreeActionDeps) {
  const {
    topics,
    checkedTopics,
    checkedSubtopics,
    allSelected,
    setCheckedTopics,
    setCheckedSubtopics,
  } = deps

  function applySelection(result: { topics: Set<string>; subtopics: Set<string> }) {
    setCheckedTopics(result.topics)
    setCheckedSubtopics(result.subtopics)
  }

  return {
    toggleTopic: (topicId: string) =>
      applySelection(computeToggleTopic(topicId, topics, checkedTopics, checkedSubtopics)),
    toggleSubtopic: (subtopicId: string, topicId: string) =>
      applySelection(
        computeToggleSubtopic(subtopicId, topicId, topics, checkedTopics, checkedSubtopics),
      ),
    selectAll: () => applySelection(computeSelectAll(allSelected, topics)),
  }
}

/**
 * Builds the imperative topic-tree action functions (load/toggle/select/reset).
 * Extracted from useTopicTree.
 */
export function createTopicTreeActions(deps: TopicTreeActionDeps) {
  const {
    setTopics,
    setCheckedTopics,
    setCheckedSubtopics,
    setLoading,
    setTopicsFailed,
    generation,
    startTransition,
  } = deps
  function applyLoadedTopics(result: TopicWithSubtopics[]) {
    setTopics(result)
    setCheckedTopics(new Set(result.map((t) => t.id)))
    setCheckedSubtopics(new Set(collectSubtopicIds(result)))
  }

  /** Shows an already-fetched tree synchronously, cancelling any load still in flight. */
  function applyTopics(result: TopicWithSubtopics[]) {
    generation.current++
    setLoading(false)
    setTopicsFailed(false)
    applyLoadedTopics(result)
  }

  function loadTopics(subjectId: string) {
    generation.current++
    const gen = generation.current
    setLoading(true)
    setTopicsFailed(false)
    startTransition(() => settleLoad(subjectId, gen, deps))
  }

  /** Reloads the subject's topics after a failed read; the failure alert stays mounted (pending) until the load settles. */
  function retry(subjectId: string) {
    generation.current++
    const gen = generation.current
    setLoading(true)
    startTransition(() => settleLoad(subjectId, gen, deps))
  }

  function reset() {
    generation.current++
    setLoading(false)
    setTopicsFailed(false)
    setTopics([])
    setCheckedTopics(new Set())
    setCheckedSubtopics(new Set())
  }

  return { loadTopics, retry, applyTopics, ...createSelectionActions(deps), reset }
}
