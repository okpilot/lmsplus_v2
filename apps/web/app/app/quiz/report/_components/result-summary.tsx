import { PassFailStatus, StatusText } from '@/components/kit/status-text'
import { Card, CardContent } from '@/components/ui/card'
import { isExamMode, MODE_LABELS, type QuizMode } from '@/lib/constants/exam-modes'
import type { QuizReportBase } from '@/lib/queries/quiz-report-types'
import { endedStatus, toEndInfo } from '@/lib/utils/ended-label'
import { formatCorrectFraction } from '@/lib/utils/format-correct-fraction'
import { getReportContext } from '../_utils/report-context'
import { DesktopStats, MobileStats } from './result-summary-stats'

type Props = Readonly<{ summary: QuizReportBase }>

/**
 * `correctCount` counts answer rows (one for each blank, slot or zone), so its divisor is
 * `answeredItems`, not the number of questions. More answered questions than questions in the session
 * means wrong input: the em dash says so, because 0 would look like a real number.
 */
function deriveStats(summary: QuizReportBase): {
  correctFraction: string
  skipped: string | number
  dateStr: string
} {
  return {
    correctFraction: formatCorrectFraction(summary.correctCount, summary.answeredItems),
    skipped:
      summary.answeredQuestions > summary.totalQuestions
        ? '—'
        : summary.totalQuestions - summary.answeredQuestions,
    dateStr: summary.endedAt ?? summary.startedAt,
  }
}

export function ResultSummary({ summary }: Readonly<Props>) {
  const isExam = isExamMode(summary.mode)
  // isExamMode has checked the mode, so the cast is safe.
  const examLabel = isExam ? MODE_LABELS[summary.mode as QuizMode] : null
  const ctx = getReportContext(summary.mode, summary.subjectCode)
  const statsProps = { summary, ...deriveStats(summary) }

  if (summary.voided) {
    const ended = endedStatus(toEndInfo(summary.endReason, summary.endActor), 'Voided')
    return (
      <Card>
        <CardContent>
          <p className="text-center text-heading">{isExam ? examLabel : ctx.noun}</p>
          {summary.subjectName && (
            <p className="text-center text-muted-foreground">{summary.subjectName}</p>
          )}
          <div className="mt-4 flex justify-center">
            <StatusText label={ended.label} tone={ended.tone} />
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardContent>
        <div className="mb-4">
          <p className="text-center text-heading">
            {isExam ? `${examLabel} Complete` : `${ctx.noun} Complete`}
          </p>
        </div>

        {isExam && summary.passed !== null && (
          <div className="mb-4 flex justify-center">
            <PassFailStatus passed={summary.passed} />
          </div>
        )}

        <DesktopStats {...statsProps} />

        <MobileStats {...statsProps} />
      </CardContent>
    </Card>
  )
}
