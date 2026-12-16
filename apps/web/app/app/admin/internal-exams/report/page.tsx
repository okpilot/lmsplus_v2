import { ResultSummary } from '@/app/app/quiz/report/_components/result-summary'
import { StaffExtensions } from '@/app/app/quiz/report/_components/staff-extensions'
import { StaffReportBreakdown } from '@/app/app/quiz/report/_components/staff-report-breakdown'
import { requireAdmin } from '@/lib/auth/require-admin'
import { PAGE_SIZE } from '@/lib/queries/quiz-report'
import { AdminInternalExamReportFooter } from './_components/admin-internal-exam-report-footer'
import { AdminInternalExamReportHeader } from './_components/admin-internal-exam-report-header'
import { loadAdminInternalExamReport } from './_loaders/load-admin-internal-exam-report'
import { parseSittingParam } from './_utils/parse-sitting-param'

export default async function AdminInternalExamReportPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ session?: string; page?: string; sitting?: string | string[] }>
}>) {
  await requireAdmin()
  const { session: sessionId, page: pageParam, sitting } = await searchParams
  const sittingId = parseSittingParam(sitting)
  const { summary, questions, extensions, totalCount, page } = await loadAdminInternalExamReport({
    sessionId,
    pageParam,
    sittingId,
  })

  return (
    <main className="space-y-section">
      <AdminInternalExamReportHeader studentName={summary.studentName} sittingId={sittingId} />
      <ResultSummary summary={summary} />
      <StaffExtensions extensions={extensions} />
      <StaffReportBreakdown
        summary={summary}
        questions={questions}
        page={page}
        totalCount={totalCount}
        pageSize={PAGE_SIZE}
      />
      <AdminInternalExamReportFooter sittingId={sittingId} />
    </main>
  )
}
