import { ResultSummary } from '@/app/app/quiz/report/_components/result-summary'
import { StaffExtensions } from '@/app/app/quiz/report/_components/staff-extensions'
import { StaffReportBreakdown } from '@/app/app/quiz/report/_components/staff-report-breakdown'
import { requireAdmin } from '@/lib/auth/require-admin'
import { PAGE_SIZE } from '@/lib/queries/quiz-report'
import { AdminInternalExamReportFooter } from './_components/admin-internal-exam-report-footer'
import { AdminInternalExamReportHeader } from './_components/admin-internal-exam-report-header'
import { loadAdminInternalExamReport } from './_loaders/load-admin-internal-exam-report'

export default async function AdminInternalExamReportPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ session?: string; page?: string }>
}>) {
  await requireAdmin()
  const { session: sessionId, page: pageParam } = await searchParams
  const { summary, questions, extensions, totalCount, page } = await loadAdminInternalExamReport({
    sessionId,
    pageParam,
  })

  return (
    <main className="space-y-section">
      <AdminInternalExamReportHeader studentName={summary.studentName} />
      <ResultSummary summary={summary} />
      <StaffExtensions extensions={extensions} />
      <StaffReportBreakdown
        summary={summary}
        questions={questions}
        page={page}
        totalCount={totalCount}
        pageSize={PAGE_SIZE}
      />
      <AdminInternalExamReportFooter />
    </main>
  )
}
