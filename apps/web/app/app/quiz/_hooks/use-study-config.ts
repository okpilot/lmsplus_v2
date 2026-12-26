import type { SubjectOption } from '@/lib/queries/quiz-query-types'
import type { PreloadPromise } from '../types'
import { useAvailableCount } from './use-available-count'
import { useFilteredCount } from './use-filtered-count'
import { useFilteredCountSync } from './use-filtered-count-sync'
import { useQuizConfigState } from './use-quiz-config-state'
import { useStudyStart } from './use-study-start'
import { useTopicTree } from './use-topic-tree'

type StudyConfigOptions = { userId: string; subjects: SubjectOption[]; preload?: PreloadPromise }

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export function useStudyConfig({ userId, subjects, preload }: StudyConfigOptions) {
  const topicTree = useTopicTree()
  const fc = useFilteredCount(preload)
  const st = useQuizConfigState({ fc, topicTree, preload })

  const availableCount = useAvailableCount({
    hasActiveFilters: st.hasActiveFilters,
    preferFiltered: true,
    filteredByTopic: fc.filteredByTopic,
    filteredBySubtopic: fc.filteredBySubtopic,
    topicTree,
  })

  const { loading, error, handleStart } = useStudyStart({
    userId,
    subjectId: st.subjectId,
    subjects,
    count: st.count,
    maxQuestions: availableCount,
    filters: st.filters,
    calcMode: st.calcMode,
    imageMode: st.imageMode,
    topicTree,
  })

  useFilteredCountSync({
    subjectId: st.subjectId,
    hasActiveFilters: st.hasActiveFilters,
    filters: st.filters,
    calcMode: st.calcMode,
    imageMode: st.imageMode,
    topicTree,
    fc,
    // start_discovery draws only multiple-choice questions, so the counts must too.
    questionType: 'multiple_choice',
  })

  return {
    subjectId: st.subjectId,
    filters: st.filters,
    setFilters: st.handleFiltersChange,
    calcMode: st.calcMode,
    setCalcMode: st.handleCalcModeChange,
    imageMode: st.imageMode,
    setImageMode: st.handleImageModeChange,
    count: st.count,
    setCount: st.setCount,
    availableCount,
    topicTree,
    filteredByTopic: st.hasActiveFilters ? fc.filteredByTopic : null,
    filteredBySubtopic: st.hasActiveFilters ? fc.filteredBySubtopic : null,
    authError: fc.authError,
    countError: fc.countError,
    isPending: topicTree.isPending || fc.isFilterPending,
    handleSubjectChange: st.handleSubjectChange,
    loading,
    error,
    handleStart,
  }
}
