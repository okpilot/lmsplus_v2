import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type { QuizReportSummary } from '@/lib/queries/quiz-report-types'

const COPY = {
  misconduct: {
    tone: 'danger',
    title: 'Ended by invigilator',
    body: 'Your invigilator ended this attempt for breaking the exam rules. No result was recorded.',
  },
  technical: {
    tone: 'caution',
    title: 'Voided',
    body: 'Voided for a technical or medical reason. Ask your invigilator or administrator about a new code.',
  },
} as const

export function EndReasonNotice({
  summary,
}: Readonly<{ summary: Pick<QuizReportSummary, 'endReason' | 'endReasonText'> }>) {
  if (summary.endReason === null) return null
  const copy = COPY[summary.endReason]
  return (
    <Alert tone={copy.tone}>
      <AlertTitle>{copy.title}</AlertTitle>
      <AlertDescription>{copy.body}</AlertDescription>
      {summary.endReasonText && (
        <AlertDescription className="whitespace-pre-wrap break-words">
          Reason: {summary.endReasonText}
        </AlertDescription>
      )}
    </Alert>
  )
}
