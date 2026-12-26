import { useEffect, useMemo } from 'react'
import type { CalcMode, ImageMode, QuestionFilterValue } from '../types'
import type { useFilteredCount } from './use-filtered-count'
import type { useTopicTree } from './use-topic-tree'

export function useFilteredCountSync(opts: {
  subjectId: string
  hasActiveFilters: boolean
  filters: QuestionFilterValue[]
  calcMode: CalcMode
  imageMode: ImageMode
  topicTree: ReturnType<typeof useTopicTree>
  fc: ReturnType<typeof useFilteredCount>
  questionType?: 'multiple_choice'
}) {
  const { subjectId, hasActiveFilters, filters, calcMode, imageMode, topicTree, fc, questionType } =
    opts
  const allTopicIds = useMemo(() => topicTree.topics.map((t) => t.id), [topicTree.topics])
  const allSubtopicIds = useMemo(
    () => topicTree.topics.flatMap((t) => t.subtopics.map((st) => st.id)),
    [topicTree.topics],
  )

  useEffect(() => {
    // Skip while the topic tree loads: until it settles, `topics` may still be the previous subject's.
    if (topicTree.isPending) return
    if (!subjectId || allTopicIds.length === 0) return
    if (!hasActiveFilters && questionType === undefined) return
    fc.refetch(subjectId, allTopicIds, allSubtopicIds, filters, calcMode, imageMode, questionType)
  }, [
    subjectId,
    hasActiveFilters,
    filters,
    calcMode,
    imageMode,
    questionType,
    allTopicIds,
    allSubtopicIds,
    topicTree.isPending,
    fc.refetch,
  ])
}
