import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { requireAdmin } from '@/lib/auth/require-admin'
import { parsePageParam } from '@/lib/utils/parse-page-param'
import { IdentityChangesContent } from './_components/identity-changes-content'
import { SessionHistoryContent } from './_components/session-history-content'
import { StudentHeader } from './_components/student-header'
import { parseSessionFilters } from './parse-filters'
import { getStudentDetail } from './queries'
import { startStudentSessions } from './start-student-sessions'

type PageProps = {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function StudentDetailPage({ params, searchParams }: Readonly<PageProps>) {
  await requireAdmin()
  const [{ id }, rawParams] = await Promise.all([params, searchParams])
  if (!UUID_RE.test(id)) notFound()

  const filters = parseSessionFilters(rawParams)
  const sessionsPromise = startStudentSessions(id, filters)

  const student = await getStudentDetail(id)
  if (!student) notFound()

  return (
    <div className="space-y-section">
      <StudentHeader student={student} />
      <Suspense fallback={<Skeleton className="h-skeleton-chart-lg rounded-card" />}>
        <SessionHistoryContent sessionsPromise={sessionsPromise} filters={filters} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-skeleton-chart-lg rounded-card" />}>
        <IdentityChangesContent studentId={id} page={parsePageParam(rawParams.changes)} />
      </Suspense>
    </div>
  )
}
