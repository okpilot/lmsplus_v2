import { useRef, useState, useTransition } from 'react'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { createTopicTreeActions, type TopicsRecovery } from './topic-tree-actions'
import { deriveTopicStats } from './topic-tree-helpers'
import { useTopicTreeState } from './use-topic-tree-state'

/**
 * @param initialTopics Server-fetched topics to seed the tree with (e.g. a
 * subject-locked form like VFR RT, where the RSC fetches topics up front).
 * All topics/subtopics start checked, mirroring what `loadTopics` sets after
 * a client fetch. Omit for the ordinary quiz-picker path, which starts empty
 * and populates via `loadTopics` on subject change.
 * @param initialFailed Seeds `topicsFailed` when the server-side topics read failed.
 */
export function useTopicTree(initialTopics?: TopicWithSubtopics[], initialFailed = false) {
  const state = useTopicTreeState(initialTopics, initialFailed)
  const [isPending, startTransition] = useTransition()
  const [loading, setLoading] = useState(false)
  const generation = useRef(0)
  const recovery = useRef<TopicsRecovery>({ unauthorized: 0, reloaded: false })
  const stats = deriveTopicStats(state.topics, state.checkedTopics, state.checkedSubtopics)

  const { retry, loadTopics, ...actions } = createTopicTreeActions({
    ...state,
    allSelected: stats.allSelected,
    setLoading,
    generation,
    recovery: recovery.current,
    startTransition,
  })

  return {
    topics: state.topics,
    checkedTopics: state.checkedTopics,
    checkedSubtopics: state.checkedSubtopics,
    topicsFailed: state.topicsFailed,
    ...stats,
    isPending: isPending && loading,
    ...actions,
    loadTopics: (subjectId: string): void => {
      void loadTopics(subjectId)
    },
    retryTopics: (subjectId: string): void => {
      void retry(subjectId)
    },
    getSelectedTopicIds: () => [...state.checkedTopics],
    getSelectedSubtopicIds: () => [...state.checkedSubtopics],
  }
}
