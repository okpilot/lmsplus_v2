import { Button } from '@/components/ui/button'
import { MarkdownText } from './markdown-text'
import { ZoomableImage } from './zoomable-image'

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
      {questionImageUrl && onOpenFigure && (
        <Button
          type="button"
          variant="bare"
          aria-label="Open figure viewer"
          onClick={(e) => onOpenFigure(e.currentTarget)}
          className="inline-block cursor-zoom-in"
        >
          {/* biome-ignore lint/performance/noImgElement: raw img — Next.js Image requires known dimensions */}
          <img
            src={questionImageUrl}
            alt=""
            aria-hidden="true"
            className="max-h-scroll-md rounded-small border border-border object-contain"
          />
        </Button>
      )}
      {questionImageUrl && !onOpenFigure && (
        <ZoomableImage
          src={questionImageUrl}
          alt="Question illustration"
          className="max-h-scroll-md"
        />
      )}
      <MarkdownText className="text-question">{questionText}</MarkdownText>
    </div>
  )
}
