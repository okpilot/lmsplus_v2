import { QuestionCard } from '@/app/app/_components/question-card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import type { QuestionTab } from '../../_components/question-tabs'
import { canOpenFigure } from '../_hooks/tools/use-viewer-guard'
import type { QuestionComments } from '../_hooks/use-comments'
import type { QuizState } from '../_hooks/use-quiz-state'
import { AnswerDock } from './answer-dock'
import { AnswerInput } from './answer-input'
import { AnswerSavedCue } from './answer-saved-cue'
import { QuizTabContent } from './quiz-tab-content'
import { ProblemAlert } from './save-line'

type QuizMainPanelProps = {
  s: QuizState
  activeTab: QuestionTab
  comments: QuestionComments
  userId: string
  onSelectionChange?: (id: string | null) => void
  keyboardHighlightedId?: string | null
  /** Opens the figure viewer; withheld when the viewer is not allowed. */
  onOpenFigure?: (from: HTMLElement) => void
}

export function QuizMainPanel({
  s,
  activeTab,
  comments,
  userId,
  onSelectionChange,
  keyboardHighlightedId,
  onOpenFigure,
}: Readonly<QuizMainPanelProps>) {
  if (!s.question) return null

  if (activeTab !== 'question') {
    return (
      <QuizTabContent
        activeTab={activeTab}
        comments={comments}
        questionId={s.questionId}
        existingAnswer={s.existingAnswer}
        explanationText={s.question.explanation_text}
        explanationImageUrl={s.question.explanation_image_url}
        userId={userId}
      />
    )
  }

  // A dialog_fill question is the transcript and nothing else: the VictorOne Part 2 task sheet
  // shows no heading above the dialogue, so a scene line here would be a crutch the real exam
  // never gives. `question_text` still holds that scene for the admin question list (the column
  // is NOT NULL) — it just stops reaching the student. See scripts/dialog-fill-content.ts R7.
  const showsQuestionCard = s.question.question_type !== 'dialog_fill'

  return (
    <div className="space-y-stack">
      {showsQuestionCard && (
        <QuestionCard
          questionText={s.question.question_text}
          questionImageUrl={s.question.question_image_url}
          onOpenFigure={canOpenFigure(s.question) ? onOpenFigure : undefined}
        />
      )}
      {s.refusal && <ProblemAlert>{s.refusal}</ProblemAlert>}
      {!s.refusal && s.error && (
        <Alert role="alert" tone="danger" size="compact">
          <AlertDescription>{s.error}</AlertDescription>
        </Alert>
      )}
      <AnswerDock>
        <AnswerInput
          s={s}
          onSelectionChange={onSelectionChange}
          keyboardHighlightedId={keyboardHighlightedId}
        />
        {s.isExam && <AnswerSavedCue key={s.questionId} saved={s.answerSaved} />}
      </AnswerDock>
    </div>
  )
}
