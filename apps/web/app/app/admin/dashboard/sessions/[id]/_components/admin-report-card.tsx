import Link from 'next/link'
// Cross-route import: these are purely presentational components with no student-specific logic
import { ResultSummary } from '@/app/app/quiz/report/_components/result-summary'
import { StaffExtensions } from '@/app/app/quiz/report/_components/staff-extensions'
import { StaffReportBreakdown } from '@/app/app/quiz/report/_components/staff-report-breakdown'
import { buttonVariants } from '@/components/ui/button-variants'
import type { QuizReportQuestion } from '@/lib/queries/quiz-report'
import type { AdminQuizReportSummary } from '@/lib/queries/quiz-report-types'
import type { ReportExtensionsResult } from '@/lib/queries/report-extensions'

type Props = Readonly<{
  summary: AdminQuizReportSummary
  questions: QuizReportQuestion[]
  page: number
  totalCount: number
  pageSize: number
  extensions: ReportExtensionsResult
}>

export function AdminReportCard({
  summary,
  questions,
  page,
  totalCount,
  pageSize,
  extensions,
}: Readonly<Props>) {
  return (
    <div className="space-y-section">
      <ResultSummary summary={summary} />
      <StaffExtensions extensions={extensions} />
      <StaffReportBreakdown
        summary={summary}
        questions={questions}
        page={page}
        totalCount={totalCount}
        pageSize={pageSize}
      />
      <div className="flex justify-center gap-3">
        <Link
          href={`/app/admin/dashboard/students/${summary.studentId}`}
          className={buttonVariants({ variant: 'outline' })}
        >
          Back to Student
        </Link>
        <Link href="/app/admin/dashboard" className={buttonVariants()}>
          Dashboard
        </Link>
      </div>
    </div>
  )
}
