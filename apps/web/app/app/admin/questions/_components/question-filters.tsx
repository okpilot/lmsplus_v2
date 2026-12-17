'use client'

import { useCallback, useState } from 'react'
import { useUpdateSearchParams } from '@/app/app/_hooks/use-update-search-params'
import { Input } from '@/components/ui/input'
import type { SyllabusTree } from '../../syllabus/types'
import type { QuestionFilters } from '../types'
import { QuestionFilterSelects } from './question-filter-selects'

type Props = {
  tree: SyllabusTree
  filters: QuestionFilters
}

const ALL = '__all__'

export function QuestionFiltersBar({ tree, filters }: Readonly<Props>) {
  const updateSearchParams = useUpdateSearchParams()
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
      updateSearchParams(updates)
    },
    [updateSearchParams],
  )

  return (
    <div className="flex flex-wrap items-center gap-3">
      <QuestionFilterSelects
        tree={tree}
        subjectId={filters.subjectId ?? ALL}
        topicId={filters.topicId ?? ALL}
        subtopicId={filters.subtopicId ?? ALL}
        status={filters.status ?? ALL}
        hasCalculations={
          filters.hasCalculations === undefined ? ALL : String(filters.hasCalculations)
        }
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
