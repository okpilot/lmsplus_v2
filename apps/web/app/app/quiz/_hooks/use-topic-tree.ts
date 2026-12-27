import { useRef, useState, useTransition } from 'react'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { createTopicTreeActions } from './topic-tree-actions'
import { deriveTopicStats } from './topic-tree-helpers'
import { useTopicTreeState } from './use-topic-tree-state'

/** `initialTopics` start with each topic and subtopic checked, as after `loadTopics`. */
export function useTopicTree(initialTopics?: TopicWithSubtopics[], initialFailed = false) {
  const state = useTopicTreeState(initialTopics, initialFailed)
  const [isPending, startTransition] = useTransition()
  const [loading, setLoading] = useState(false)
  const generation = useRef(0)
  const reloadOnRetry = useRef(false)
  const stats = deriveTopicStats(state.topics, state.checkedTopics, state.checkedSubtopics)

  const { retry, loadTopics, ...actions } = createTopicTreeActions({
    ...state,
    allSelected: stats.allSelected,
    setLoading,
    generation,
    reloadOnRetry,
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
