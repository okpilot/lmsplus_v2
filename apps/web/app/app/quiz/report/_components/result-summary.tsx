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
 * Derive the two numbers both layouts render. Kept out of the render body so both layouts
 * share one expression: the pre-fix code repeated the SAME `isExam ? totalQuestions` fraction
 * in each, so the scale bug had to be fixed in two places. Duplication did not cause the
 * defect — both copies were wrong identically — it only doubled the fix.
 *
 * `correctFraction` divides ITEM by ITEM. `quiz_sessions.correct_count` is written
 * item-level by every writer (`finish_quiz_session` and `complete_overdue_exam_session`
 * both score through `_score_graded_session`, which counts correct answer rows), so dividing
 * it by the QUESTION-level `total_questions` produced a numerator larger than its denominator
 * on real exams. `answeredItems === 0` renders an em dash rather than
 * "0 / 0" — the timer-expiry path zeroes the counts and inserts no answer rows at all.
 *
 * `skipped` renders an em dash whenever `answeredQuestions` exceeds `totalQuestions` — a
 * defensive guard against incoherent inputs, wherever they originate: a distinct-question
 * count should never exceed the session's total, so if it does, the numbers are not
 * trustworthy. An em dash rather than a clamped 0, because 0 reads as authoritative while
 * being wrong in the direction that flatters the student. NOTE this guard only fires when the
 * row count EXCEEDS `totalQuestions` — a caller whose count lands at or below the question
 * total is not caught here and must supply a correct distinct-question count itself.
 */
function deriveStats(summary: QuizReportBase): {
  correctFraction: string
  skipped: string | number
  dateStr: string
} {
  return {
    correctFraction: formatCorrectFraction(summary.correctCount, summary.answeredItems),
    // When answeredQuestions exceeds totalQuestions the inputs are incoherent (see the
    // note above). Render an em dash rather than clamping to 0: a 0 reads as
    // authoritative and is silently wrong in the direction that flatters the student,
    // whereas "—" says the number is not known. Same idiom as correctFraction.
    skipped:
      summary.answeredQuestions > summary.totalQuestions
        ? '—'
        : summary.totalQuestions - summary.answeredQuestions,
    dateStr: summary.endedAt ?? summary.startedAt,
  }
}

export function ResultSummary({ summary }: Readonly<Props>) {
  const isExam = isExamMode(summary.mode)
  // summary.mode is typed `string`; isExamMode confirms it's a valid exam mode at runtime,
  // so the narrow cast for MODE_LABELS lookup is safe.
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
