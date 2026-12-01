import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type { QuizReportSummary } from '@/lib/queries/quiz-report-types'

const COPY = {
  misconduct: {
    tone: 'danger',
    title: 'Ended by invigilator',
    body: 'This attempt was ended for breaking the exam rules. It counts as an attempt and has no result.',
  },
  technical: {
    tone: 'caution',
    title: 'Voided',
    body: 'Voided for a technical or medical reason. It does not count as an attempt. You can sit this exam in a later sitting.',
  },
} as const

export function EndReasonNotice({
  summary,
}: Readonly<{ summary: Pick<QuizReportSummary, 'endReason' | 'endReasonText'> }>) {
  if (!summary.endReason) return null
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
