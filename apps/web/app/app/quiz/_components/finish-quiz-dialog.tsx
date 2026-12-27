'use client'

import { type ReactNode, useId, useRef } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import { ProblemAlert } from '../session/_components/save-line'
import { useConnectionBlocked, useConnectionState } from '../session/_hooks/use-connection-state'
import type { QuizPendingAction } from '../session/_hooks/use-quiz-submit'
import { unavailableText } from '../session/_utils/save-line-text'
import { DialogBody } from './finish-quiz-dialog/dialog-body'
import { DialogFooter } from './finish-quiz-dialog/dialog-footer'
import { isSubmitWarningShown } from './finish-quiz-dialog/finish-quiz-dialog-helpers'
import { useFinishQuizDialog } from './finish-quiz-dialog/use-finish-quiz-dialog'

type FinishQuizDialogProps = {
  open: boolean
  answeredCount: number
  totalQuestions: number
  /** True while any of submit/save/discard is in flight — disables every button. */
  submitting: boolean
  /** Which action is in flight — drives each button's own spinner + label. */
  pendingAction?: QuizPendingAction
  error?: string | null
  /** The last action stopped because the connection was lost or slow. */
  stopped?: boolean
  /** The state of the connection and of the answers. */
  saveLine?: ReactNode
  onSubmit: () => void
  onCancel: () => void
  onSave: () => void
  onDiscard: () => void
  isExam?: boolean
  /** DB-level exam mode. Drives title and discard-button visibility. */
  examMode?: DbQuizMode
  timeExpired?: boolean
  /** A picked option on the current question that was never submitted. */
  pendingSelection?: boolean
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export function FinishQuizDialog({
  open,
  answeredCount,
  totalQuestions,
  submitting,
  pendingAction,
  error,
  stopped,
  saveLine,
  onSubmit,
  onCancel,
  onSave,
  onDiscard,
  isExam,
  examMode,
  timeExpired,
  pendingSelection,
}: Readonly<FinishQuizDialogProps>) {
  const {
    countdown,
    confirmingDiscard,
    confirmingSubmit,
    unanswered,
    canDismiss,
    canDiscard,
    examLabel,
    title,
    handleClose,
    handleSubmitClick,
    cancelSubmitConfirm,
    openDiscardConfirm,
    cancelDiscardConfirm,
  } = useFinishQuizDialog({
    open,
    answeredCount,
    totalQuestions,
    submitting,
    onSubmit,
    onCancel,
    isExam,
    examMode,
    timeExpired,
  })

  const blocked = useConnectionBlocked()
  const { status } = useConnectionState()
  // A submit after the time is over waits for the connection on its own.
  const unavailable = timeExpired ? null : unavailableText(status)
  const reasonId = useId()
  const unavailableId = unavailable ? reasonId : undefined
  const popupRef = useRef<HTMLDivElement>(null)

  return (
    <Dialog
      open={open && !blocked}
      onOpenChange={(next) => {
        if (!next) handleClose()
      }}
      disablePointerDismissal={!canDismiss || submitting}
    >
      <DialogContent
        ref={popupRef}
        initialFocus={popupRef}
        showCloseButton={false}
        overlayClassName="bg-scrim supports-backdrop-filter:backdrop-blur-none"
        className="block max-h-(--dialog-max-h) overflow-y-auto p-6 sm:max-w-dialog-md"
      >
        <DialogTitle className="text-heading">{title}</DialogTitle>
        {saveLine && <div className="mt-3">{saveLine}</div>}
        <DialogBody
          answeredCount={answeredCount}
          totalQuestions={totalQuestions}
          submitting={submitting}
          pendingAction={pendingAction}
          error={error}
          isExam={isExam}
          timeExpired={timeExpired}
          pendingSelection={pendingSelection}
          countdown={countdown}
          unanswered={unanswered}
          confirmingSubmit={confirmingSubmit}
          confirmingDiscard={confirmingDiscard}
          canDiscard={canDiscard}
          onSubmit={onSubmit}
          onDiscard={onDiscard}
          cancelSubmitConfirm={cancelSubmitConfirm}
          cancelDiscardConfirm={cancelDiscardConfirm}
          unavailableId={unavailableId}
        />
        {unavailable && (
          <p id={reasonId} className="mt-4 text-caption text-muted-foreground">
            {unavailable}
          </p>
        )}
        {stopped && !unavailable && !timeExpired && (
          <div className="mt-4">
            <ProblemAlert>
              Stopped: the connection was lost or slow. Press the button again.
            </ProblemAlert>
          </div>
        )}

        <DialogFooter
          answeredCount={answeredCount}
          submitting={submitting}
          pendingAction={pendingAction}
          isExam={isExam}
          examLabel={examLabel}
          timeExpired={timeExpired}
          canDismiss={canDismiss}
          canDiscard={canDiscard}
          submitWarningShown={isSubmitWarningShown({ confirmingSubmit, unanswered, timeExpired })}
          onSubmitClick={handleSubmitClick}
          onSave={onSave}
          onDiscardOpen={openDiscardConfirm}
          onClose={handleClose}
          unavailableId={unavailableId}
        />
      </DialogContent>
    </Dialog>
  )
}
