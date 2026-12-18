import type { ReactNode } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import type { QuestionTab } from '../../_components/question-tabs'
import type { QuestionComments } from '../_hooks/use-comments'
import type { QuizState } from '../_hooks/use-quiz-state'
import { answerSlotActions } from '../_utils/answer-slot-actions'
import { canFlagQuestion } from '../_utils/can-flag-question'
import { slotAction } from '../_utils/slot-action'
import type { UnconfirmedNoticeKind } from '../_utils/unconfirmed-picks'
import { QuizCardHeader } from './quiz-card-header'
import { QuizMainPanel } from './quiz-main-panel'
import { QuizNavBar } from './quiz-nav-bar'

type QuizQuestionCardProps = {
  s: QuizState
  activeTab: QuestionTab
  comments: QuestionComments
  userId: string
  totalQuestions: number
  examMode?: DbQuizMode
  isFlagged: boolean
  flagLoading: boolean
  onToggleFlag: () => void
  pendingOptionId: string | null
  onSelectionChange: (id: string | null) => void
  keyboardHighlightedId: string | null
  unconfirmedNotice?: UnconfirmedNoticeKind
  toolbox?: ReactNode
  onOpenFigure?: (from: HTMLElement) => void
}

/** Counter and toggles, the question with its answers, then Previous and the action slot. */
export function QuizQuestionCard({
  s,
  activeTab,
  comments,
  userId,
  totalQuestions,
  examMode,
  isFlagged,
  flagLoading,
  onToggleFlag,
  pendingOptionId,
  onSelectionChange,
  keyboardHighlightedId,
  unconfirmedNotice,
  toolbox,
  onOpenFigure,
}: Readonly<QuizQuestionCardProps>) {
  return (
    <Card>
      <CardContent>
        <QuizCardHeader
          currentIndex={s.currentIndex}
          totalQuestions={totalQuestions}
          questionNumber={s.question?.question_number ?? null}
          canFlag={canFlagQuestion({ isExam: s.isExam, examMode })}
          isFlagged={isFlagged}
          flagLoading={flagLoading}
          isPinned={s.isPinned}
          onToggleFlag={onToggleFlag}
          onTogglePin={s.togglePin}
          toolbox={toolbox}
        />
      </CardContent>
      <CardContent>
        <QuizMainPanel
          s={s}
          activeTab={activeTab}
          comments={comments}
          userId={userId}
          onSelectionChange={onSelectionChange}
          keyboardHighlightedId={keyboardHighlightedId}
          pendingOptionId={pendingOptionId}
          unconfirmedNotice={unconfirmedNotice}
          onOpenFigure={onOpenFigure}
        />
      </CardContent>
      <CardContent>
        <QuizNavBar
          currentIndex={s.currentIndex}
          totalQuestions={totalQuestions}
          action={slotAction(s, activeTab)}
          canSubmit={!!pendingOptionId}
          // #533: the spinner fires on the per-answer checkAnswer RPC (answering), not the session-level submitting.
          submitting={s.answering}
          isExam={s.isExam}
          onPrev={() => s.navigate(-1)}
          onNext={() => s.navigate(1)}
          canChange={s.canChange}
          changeReason={s.savingText ?? undefined}
          {...answerSlotActions(s, pendingOptionId)}
        />
      </CardContent>
    </Card>
  )
}
