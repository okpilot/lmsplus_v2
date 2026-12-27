'use client'

import { Flag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { QuizReportQuestion } from '@/lib/queries/quiz-report'
import { formatMsDuration } from './format-duration'
import { useReportFlag } from './report-flag-context'

export function ReportQuestionHeader({
  question,
  label,
}: Readonly<{
  question: QuizReportQuestion
  label: string
}>) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-caption-strong text-muted-foreground">{label}</span>
      <span className="text-body">{question.questionText}</span>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <span className="text-caption text-muted-foreground">
          {formatMsDuration(question.responseTimeMs)}
        </span>
        {question.questionType !== 'unavailable' && <FlagButton questionId={question.questionId} />}
      </div>
    </div>
  )
}

function FlagButton({ questionId }: Readonly<{ questionId: string }>) {
  // Null on admin report views (no provider) — the flag toggle is student-only.
  const flag = useReportFlag()
  if (!flag) return null
  const isFlagged = flag.isFlagged(questionId)
  const isFlagToggling = flag.isToggling(questionId)

  return (
    <Button
      variant="toggle"
      size="icon-sm"
      type="button"
      data-testid="report-flag-button"
      onClick={() => {
        // Guards programmatic invocation; pointer clicks are also blocked by
        // `disabled:pointer-events-none`. HTML `disabled` is not a behavioral contract.
        if (!isFlagToggling) flag.toggle(questionId)
      }}
      aria-pressed={isFlagged}
      aria-label={isFlagged ? 'Unflag question' : 'Flag question'}
      disabled={isFlagToggling}
    >
      <Flag
        aria-hidden
        className={isFlagged ? 'size-icon-sm fill-caution text-caution' : 'size-icon-sm'}
      />
    </Button>
  )
}
