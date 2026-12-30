import { unstable_rethrow } from 'next/navigation'
import { getDashboardStudents } from '../queries'
import type { DashboardFilters } from '../types'
import { ContentErrorFallback } from './content-error-fallback'
import { StudentTableShell } from './student-table-shell'

type Props = Readonly<{ filters: DashboardFilters }>

export async function StudentTableContent({ filters }: Readonly<Props>) {
  try {
    const { students, totalCount } = await getDashboardStudents(filters)
    return (
      <StudentTableShell
        now={Date.now()}
        students={students}
        totalCount={totalCount}
        filters={filters}
      />
    )
  } catch (error) {
    unstable_rethrow(error)
    return <ContentErrorFallback message="Failed to load students. Please refresh the page." />
  }
}
