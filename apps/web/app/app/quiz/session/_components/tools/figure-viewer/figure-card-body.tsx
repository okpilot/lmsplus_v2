'use client'

import { MarkdownText } from '@/app/app/_components/markdown-text'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { useQuizSession } from '../../../_hooks/use-quiz-session'
import { answerSlotActions } from '../../../_utils/answer-slot-actions'
import { slotAction } from '../../../_utils/slot-action'
import { AnswerSlot } from '../../answer-dock'
import { ChangeAnswerButton } from '../../change-answer-button'
import { SubmitAnswerButton } from '../../submit-answer-button'

type FigureCardBodyProps = {
  s: ReturnType<typeof useQuizSession>['s']
  ui: Pick<ReturnType<typeof useQuizSession>['ui'], 'pendingOptionId'>
}

/** Stem, session error, the docked answer control and (multiple choice) Submit. */
export function FigureCardBody({ s, ui }: Readonly<FigureCardBodyProps>) {
  const { question } = s
  if (!question) return null
  return (
    <>
      <MarkdownText className="text-question">{question.question_text}</MarkdownText>
      {s.error && (
        <Alert role="alert" tone="danger" size="compact">
          <AlertDescription>{s.error}</AlertDescription>
        </Alert>
      )}
      <AnswerSlot />
      <FigureAnswerButtons s={s} pendingOptionId={ui.pendingOptionId} />
    </>
  )
}

/** Submit (or Confirm), and in an exam Change Answer and Keep saved answer; never Next. */
function FigureAnswerButtons({
  s,
  pendingOptionId,
}: Readonly<{ s: FigureCardBodyProps['s']; pendingOptionId: string | null }>) {
  const action = slotAction(s, 'question')
  const on = answerSlotActions(s, pendingOptionId)
  if (action === 'change') {
    return (
      <div className="flex justify-end">
        <ChangeAnswerButton
          disabled={!s.canChange}
          reason={s.savingText ?? undefined}
          onClick={on.onChange}
        />
      </div>
    )
  }
  if (action !== 'submit' && action !== 'confirm-change') return null
  return (
    <div className="flex justify-end gap-2">
      {action === 'confirm-change' && (
        <Button key="keep" type="button" variant="outline" onClick={on.onKeep}>
          Keep saved answer
        </Button>
      )}
      <SubmitAnswerButton
        key={action === 'confirm-change' ? 'confirm' : 'submit'}
        canSubmit={!!pendingOptionId}
        submitting={s.answering}
        isExam={s.isExam}
        onSubmit={on.onSubmit}
      />
    </div>
  )
}
