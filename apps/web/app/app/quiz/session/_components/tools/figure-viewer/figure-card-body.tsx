'use client'

import { MarkdownText } from '@/app/app/_components/markdown-text'
import { Alert, AlertDescription } from '@/components/ui/alert'
import type { useQuizSession } from '../../../_hooks/use-quiz-session'
import { slotAction } from '../../../_utils/slot-action'
import { AnswerSlot } from '../../answer-dock'
import { ProblemAlert } from '../../save-line'
import { SubmitAnswerButton } from '../../submit-answer-button'

type FigureCardBodyProps = {
  s: ReturnType<typeof useQuizSession>['s']
  ui: Pick<ReturnType<typeof useQuizSession>['ui'], 'pendingOptionId'>
}

/** Stem, refusal or session error, the docked answer control and (multiple choice) Submit. */
export function FigureCardBody({ s, ui }: Readonly<FigureCardBodyProps>) {
  const { question } = s
  if (!question) return null
  return (
    <>
      <MarkdownText className="text-question">{question.question_text}</MarkdownText>
      {s.refusal && <ProblemAlert>{s.refusal}</ProblemAlert>}
      {!s.refusal && s.error && (
        <Alert role="alert" tone="danger" size="compact">
          <AlertDescription>{s.error}</AlertDescription>
        </Alert>
      )}
      <AnswerSlot />
      {slotAction(s, 'question') === 'submit' && (
        <div className="flex justify-end">
          <SubmitAnswerButton
            canSubmit={!!ui.pendingOptionId}
            submitting={s.answering}
            isExam={s.isExam}
            onSubmit={async () => {
              if (ui.pendingOptionId) await s.handleSelectAnswer(ui.pendingOptionId)
            }}
          />
        </div>
      )}
    </>
  )
}
