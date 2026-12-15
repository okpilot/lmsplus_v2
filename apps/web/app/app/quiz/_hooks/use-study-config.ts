import type { SubjectOption } from '@/lib/queries/quiz-query-types'
import type { PreloadPromise } from '../types'
import { useAvailableCount } from './use-available-count'
import { useFilteredCount } from './use-filtered-count'
import { useFilteredCountSync } from './use-filtered-count-sync'
import { useQuizConfigState } from './use-quiz-config-state'
import { useStudyStart } from './use-study-start'
import { useTopicTree } from './use-topic-tree'

type StudyConfigOptions = { userId: string; subjects: SubjectOption[]; preload?: PreloadPromise }

/**
 * Discovery-mode config orchestration. Mirrors useQuizConfig's quiz branch (minus
 * exam mode): like "New Quiz" it NAVIGATES to /app/quiz/session on start (use-study-
 * start writes the pre-marked handoff and reuses the real session runner).
 *
 * The discovery FETCH is MC-only (`start_discovery` draws MC only), so the count path
 * matches: `useFilteredCountSync` fires with `questionType: 'multiple_choice'` even with no other active filter, and
 * `useAvailableCount` is given `preferFiltered: true` so the slider max / Start
 * button / count badge always reflect the real MC pool on a mixed subject (#1008).
 */
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1606)
export function useStudyConfig({ userId, subjects, preload }: StudyConfigOptions) {
  const topicTree = useTopicTree()
  const fc = useFilteredCount(preload)
  const st = useQuizConfigState({ fc, topicTree, preload })

  const availableCount = useAvailableCount({
    hasActiveFilters: st.hasActiveFilters,
    // Discovery counts the MC-only pool regardless of other filters (#1008).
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
    // Discovery fetches MC-only (startStudy) — count the same pool so the slider
    // max / Start button / count badge match the real fetchable set (#1008).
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
