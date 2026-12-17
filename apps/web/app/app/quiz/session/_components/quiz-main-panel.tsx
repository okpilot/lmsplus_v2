import { CircleAlert } from 'lucide-react'
import { QuestionCard } from '@/app/app/_components/question-card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import type { QuestionTab } from '../../_components/question-tabs'
import { canOpenFigure } from '../_hooks/tools/use-viewer-guard'
import type { QuestionComments } from '../_hooks/use-comments'
import type { QuizState } from '../_hooks/use-quiz-state'
import type { UnconfirmedNoticeKind } from '../_utils/unconfirmed-picks'
import { AnswerDock } from './answer-dock'
import { AnswerInput } from './answer-input'
import { AnswerSavedCue } from './answer-saved-cue'
import { QuizTabContent } from './quiz-tab-content'

type QuizMainPanelProps = {
  s: QuizState
  activeTab: QuestionTab
  comments: QuestionComments
  userId: string
  onSelectionChange?: (id: string | null) => void
  keyboardHighlightedId?: string | null
  pendingOptionId?: string | null
  unconfirmedNotice?: UnconfirmedNoticeKind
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
  pendingOptionId,
  unconfirmedNotice,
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
      {s.error && (
        <Alert role="alert" tone="danger" size="compact">
          <AlertDescription>{s.error}</AlertDescription>
        </Alert>
      )}
      <AnswerDock>
        <AnswerInput
          s={s}
          onSelectionChange={onSelectionChange}
          keyboardHighlightedId={keyboardHighlightedId}
          pendingOptionId={pendingOptionId}
        />
        {s.isExam && (
          <AnswerSavedCue key={s.questionId} saved={s.answerSaved} changing={s.changing} />
        )}
        <UnconfirmedNotice notice={unconfirmedNotice ?? null} />
      </AnswerDock>
    </div>
  )
}

const NOTICE_TEXT = {
  changed:
    'You did not confirm your new choice. Your saved answer counts until you confirm. Choose Change Answer to pick again.',
  first: 'You picked an answer but did not confirm it. This question counts as unanswered.',
} as const

function noticeText(notice: NonNullable<UnconfirmedNoticeKind>): string {
  if (typeof notice === 'string') return NOTICE_TEXT[notice]
  return notice.hasSaved
    ? `Your change was not saved: ${notice.refused} Your saved answer counts.`
    : `Your answer was not saved: ${notice.refused} This question counts as unanswered.`
}

function UnconfirmedNotice({ notice }: Readonly<{ notice: UnconfirmedNoticeKind }>) {
  if (!notice) return null
  return (
    <Alert role="alert" tone="caution" size="compact" data-testid="unconfirmed-notice">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{noticeText(notice)}</AlertDescription>
    </Alert>
  )
}
