'use client'

import { useRouter } from 'next/navigation'
import { useCallback } from 'react'
import { PaginationBar } from '@/app/app/_components/pagination-bar'
import { useUpdateSearchParams } from '@/app/app/_hooks/use-update-search-params'
import { SortableTableHead } from '@/components/sortable-table-head'
import { EmptyNote } from '@/components/ui/empty'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { DashboardFilters, DashboardStudent } from '../types'
import { STUDENTS_PAGE_SIZE } from '../types'
import { StudentStatusFilter } from './student-status-filter'
import { StudentRow } from './student-table-helpers'

const SORTABLE_COLUMNS: { field: DashboardFilters['sort']; label: string }[] = [
  { field: 'name', label: 'Name' },
  { field: 'lastActive', label: 'Last Active' },
  { field: 'sessions', label: 'Sessions' },
  { field: 'avgScore', label: 'Avg Score' },
  { field: 'mastery', label: 'Mastery' },
]

type Props = Readonly<{
  /** The time of the server in ms. */
  now: number
  students: DashboardStudent[]
  totalCount: number
  filters: DashboardFilters
}>

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export function StudentTableShell({ now, students, totalCount, filters }: Readonly<Props>) {
  const router = useRouter()
  const updateParams = useUpdateSearchParams()

  const handleStatusChange = useCallback(
    (value: string | null) => {
      updateParams({
        status: !value || value === 'all' ? null : value,
        page: null,
      })
    },
    [updateParams],
  )

  const handleSort = useCallback(
    (field: DashboardFilters['sort']) => {
      const nextDir = filters.sort === field && filters.dir === 'asc' ? 'desc' : 'asc'
      updateParams({ sort: field, dir: nextDir, page: null })
    },
    [updateParams, filters.sort, filters.dir],
  )

  const statusFilter = (
    <StudentStatusFilter value={filters.status ?? 'all'} onChange={handleStatusChange} />
  )

  if (totalCount === 0) {
    return (
      <div className="space-y-stack">
        {statusFilter}
        <EmptyNote>No students found.</EmptyNote>
      </div>
    )
  }

  if (students.length === 0) {
    return (
      <div className="space-y-stack">
        {statusFilter}
        <EmptyNote>No students on this page. Try going back to page 1.</EmptyNote>
        <PaginationBar
          page={filters.page}
          totalCount={totalCount}
          pageSize={STUDENTS_PAGE_SIZE}
          entityLabel="students"
        />
      </div>
    )
  }

  return (
    <div className="space-y-stack">
      {statusFilter}
      <Table>
        <TableHeader>
          <TableRow>
            {SORTABLE_COLUMNS.map((col) => (
              <SortableTableHead
                key={col.field}
                field={col.field}
                label={col.label}
                activeSort={filters.sort}
                activeDir={filters.dir}
                onSort={handleSort}
              />
            ))}
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {students.map((s) => (
            <StudentRow
              key={s.id}
              now={now}
              student={s}
              onClick={() => router.push(`/app/admin/dashboard/students/${s.id}`)}
            />
          ))}
        </TableBody>
      </Table>
      <PaginationBar
        page={filters.page}
        totalCount={totalCount}
        pageSize={STUDENTS_PAGE_SIZE}
        entityLabel="students"
      />
    </div>
  )
}
