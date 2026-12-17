'use client'

import { startTransition, useCallback, useOptimistic, useState } from 'react'
import { useUpdateSearchParams } from '@/app/app/_hooks/use-update-search-params'
import { Input } from '@/components/ui/input'
import type { SyllabusTree } from '../../syllabus/types'
import type { QuestionFilters } from '../types'
import { QuestionFilterSelects } from './question-filter-selects'
import { nextShownFilters } from './question-filters-shown'

type Props = {
  tree: SyllabusTree
  filters: QuestionFilters
}

const ALL = '__all__'

export function QuestionFiltersBar({ tree, filters }: Readonly<Props>) {
  const updateSearchParams = useUpdateSearchParams()
  const [shown, setShown] = useOptimistic(filters)
  const [searchText, setSearchText] = useState(filters.search ?? '')

  const updateFilter = useCallback(
    (key: string, value: string | null | undefined) => {
      const updates: Record<string, string | null> = {
        page: null,
        [key]: !value || value === ALL ? null : value,
      }
      if (key === 'subjectId') {
        updates.topicId = null
        updates.subtopicId = null
      }
      if (key === 'topicId') updates.subtopicId = null
      startTransition(() => {
        setShown(nextShownFilters(shown, key, value))
        updateSearchParams(updates)
      })
    },
    [updateSearchParams, setShown, shown],
  )

  return (
    <div className="flex flex-wrap items-center gap-3">
      <QuestionFilterSelects
        tree={tree}
        subjectId={shown.subjectId ?? ALL}
        topicId={shown.topicId ?? ALL}
        subtopicId={shown.subtopicId ?? ALL}
        status={shown.status ?? ALL}
        hasCalculations={shown.hasCalculations === undefined ? ALL : String(shown.hasCalculations)}
        onFilterChange={updateFilter}
      />

      <Input
        type="search"
        placeholder="Search question text..."
        aria-label="Search questions"
        value={searchText}
        onChange={(e) => {
          const val = e.target.value
          setSearchText(val)
          if (val === '') updateFilter('search', undefined)
        }}
        className="w-col-lg"
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            updateFilter('search', searchText.trim() || undefined)
          }
        }}
      />
    </div>
  )
}
