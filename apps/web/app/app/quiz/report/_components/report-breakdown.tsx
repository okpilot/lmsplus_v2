import { QuestionBreakdown } from './question-breakdown'

type Props = Readonly<{
  summary: { voided: boolean }
  questions: React.ComponentProps<typeof QuestionBreakdown>['questions']
  page: number
  totalCount: number
  pageSize: number
}>

export function ReportBreakdown({ summary, ...breakdown }: Readonly<Props>) {
  if (summary.voided) return null
  return <QuestionBreakdown {...breakdown} />
}
