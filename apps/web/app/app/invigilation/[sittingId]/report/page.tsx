import { ResultSummary } from '@/app/app/quiz/report/_components/result-summary'
import { StaffExtensions } from '@/app/app/quiz/report/_components/staff-extensions'
import { StaffReportBreakdown } from '@/app/app/quiz/report/_components/staff-report-breakdown'
import { PAGE_SIZE } from '@/lib/queries/quiz-report'
import { gateStaff } from '../../staff-or-load-failure'
import { parseSittingId } from '../parse-sitting-id'
import { InvigilationReportHeader } from './_components/invigilation-report-header'
import { loadInvigilationReport } from './_loaders/load-invigilation-report'

type PageProps = {
  params: Promise<{ sittingId: string }>
  searchParams: Promise<{ session?: string; page?: string }>
}

export default async function InvigilationReportPage({
  params,
  searchParams,
}: Readonly<PageProps>) {
  await gateStaff()
  const sittingId = parseSittingId((await params).sittingId)
  const { session: sessionId, page: pageParam } = await searchParams
  const { summary, questions, totalCount, page, extensions } = await loadInvigilationReport({
    sittingId,
    sessionId,
    pageParam,
  })

  return (
    <main className="space-y-section">
      <InvigilationReportHeader studentName={summary.studentName} sittingId={sittingId} />
      <ResultSummary summary={summary} />
      <StaffExtensions extensions={extensions} />
      <StaffReportBreakdown
        summary={summary}
        questions={questions}
        page={page}
        totalCount={totalCount}
        pageSize={PAGE_SIZE}
      />
    </main>
  )
}
