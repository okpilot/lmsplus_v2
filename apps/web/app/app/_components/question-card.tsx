import { MarkdownText } from './markdown-text'
import { QuestionFigure } from './question-figure'

type QuestionCardProps = {
  questionText: string
  questionImageUrl: string | null
  questionNumber?: number
  totalQuestions?: number
  dbQuestionNumber?: string | null
  /** Quiz runner only: the figure opens the in-page viewer instead of a new tab. */
  onOpenFigure?: (from: HTMLElement) => void
}

export function QuestionCard({
  questionText,
  questionImageUrl,
  questionNumber,
  totalQuestions,
  dbQuestionNumber,
  onOpenFigure,
}: Readonly<QuestionCardProps>) {
  return (
    <div className="space-y-stack">
      {questionNumber != null && totalQuestions != null && (
        <div className="flex items-center justify-between">
          <p className="text-label-strong">
            Question {questionNumber} of {totalQuestions}
          </p>
          {dbQuestionNumber && (
            <span className="tabular-nums text-caption text-muted-foreground">
              No. {dbQuestionNumber}
            </span>
          )}
        </div>
      )}
      {questionImageUrl && <QuestionFigure url={questionImageUrl} onOpen={onOpenFigure} />}
      <MarkdownText className="text-question">{questionText}</MarkdownText>
    </div>
  )
}
