import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type { QuizReportSummary } from '@/lib/queries/quiz-report-types'
import { ENDED_BY_ADMINISTRATOR, ENDED_BY_INVIGILATOR, toEndInfo } from '@/lib/utils/ended-label'

const COPY = {
  misconduct: {
    tone: 'danger',
    invigilator: {
      title: ENDED_BY_INVIGILATOR,
      body: 'This attempt was ended for breaking the exam rules. It counts as an attempt and has no result.',
    },
    admin: {
      title: ENDED_BY_ADMINISTRATOR,
      body: 'This attempt was ended by an administrator for breaking the exam rules. It counts as an attempt and has no result.',
    },
  },
  technical: {
    tone: 'caution',
    title: 'Voided',
    body: 'Voided for a technical or medical reason. It does not count as an attempt. You can sit this exam in a later sitting.',
  },
} as const

export function EndReasonNotice({
  summary,
}: Readonly<{ summary: Pick<QuizReportSummary, 'endReason' | 'endReasonText' | 'endActor'> }>) {
  const info = toEndInfo(summary.endReason, summary.endActor)
  if (!info) return null
  const kind = COPY[info.reason]
  const copy = 'invigilator' in kind ? { tone: kind.tone, ...kind[info.actor] } : kind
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
