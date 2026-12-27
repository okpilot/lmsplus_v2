import { CircleCheck, CircleX } from 'lucide-react'
import { ZoomableImage } from '@/app/app/_components/zoomable-image'
import type { QuizReportQuestion } from '@/lib/queries/quiz-report'
import { isQuestionAnswered } from '@/lib/queries/report-question-answered'
import { ReportAnswerBody } from './report-answer-body'
import { ReportExplanation } from './report-explanation'
import { ReportQuestionHeader } from './report-question-header'

export function ReportQuestionRow({
  question,
  index,
}: Readonly<{
  question: QuizReportQuestion
  index: number
}>) {
  const label = question.questionNumber ?? `Q${index + 1}`
  const isAnswered = isQuestionAnswered(question)

  return (
    <div className="px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 shrink-0">
          {question.isCorrect ? (
            <CircleCheck role="img" aria-label="Correct" className="size-icon text-success" />
          ) : (
            <CircleX role="img" aria-label="Incorrect" className="size-icon text-danger" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <ReportQuestionHeader question={question} label={label} />

          {question.questionImageUrl && (
            <div className="mt-2">
              <ZoomableImage
                src={question.questionImageUrl}
                alt="Question illustration"
                className="max-h-scroll-md"
              />
            </div>
          )}

          {!isAnswered && <p className="mt-1 text-caption text-muted-foreground">Not answered</p>}

          <ReportAnswerBody question={question} />

          <ReportExplanation question={question} />
        </div>
      </div>
    </div>
  )
}
