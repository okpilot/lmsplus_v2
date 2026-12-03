import { QuestionBreakdown } from './question-breakdown'

type Props = Readonly<
  { summary: { voided: boolean } } & React.ComponentProps<typeof QuestionBreakdown>
>

export function StaffReportBreakdown({ summary, ...breakdown }: Readonly<Props>) {
  if (summary.voided && breakdown.totalCount === 0) {
    return (
      <p className="text-body text-muted-foreground">
        Voided before hand-in. No answers were submitted.
      </p>
    )
  }
  return <QuestionBreakdown {...breakdown} />
}
