'use client'

import { useEffect, useState } from 'react'
import { useAutoSubmitCountdown } from '../../_hooks/use-auto-submit-countdown'
import {
  buildFinishDialogHandlers,
  deriveFinishDialogView,
  type FinishQuizDialogState,
  type UseFinishQuizDialogOpts,
} from './finish-quiz-dialog-helpers'

export type { FinishQuizDialogState, UseFinishQuizDialogOpts }

const NO_PICKS: number[] = []
const noop = () => undefined

/** The question lists of the submit stop; each is empty when the host passes none. */
function withListDefaults(opts: Readonly<UseFinishQuizDialogOpts>) {
  return {
    unconfirmed: opts.unconfirmed ?? NO_PICKS,
    refused: opts.refused ?? NO_PICKS,
    refusedFirst: opts.refusedFirst ?? NO_PICKS,
    unknown: opts.unknown ?? NO_PICKS,
  }
}

export function useFinishQuizDialog(
  opts: Readonly<UseFinishQuizDialogOpts>,
): FinishQuizDialogState {
  const { open, answeredCount, totalQuestions, submitting, onSubmit, onCancel } = opts
  const { isExam, examMode, timeExpired } = opts
  const lists = withListDefaults(opts)
  const onUnconfirmedListed = opts.onUnconfirmedListed ?? noop

  const [confirmingDiscard, setConfirmingDiscard] = useState(false)
  const [confirmingSubmit, setConfirmingSubmit] = useState(false)
  // The timer's submit, auto or by the student, carries the flag: it never stops on a message from the server.
  const timerEnded = !!timeExpired && !!isExam
  const submit = () => (timerEnded ? onSubmit({ timeExpired: true }) : onSubmit())
  const countdown = useAutoSubmitCountdown({
    active: open && timerEnded,
    seconds: 10,
    submitting,
    onSubmit: submit,
  })

  useEffect(() => {
    if (!open || (timeExpired && isExam)) {
      setConfirmingDiscard(false)
      setConfirmingSubmit(false)
    }
  }, [open, timeExpired, isExam])

  const view = deriveFinishDialogView({
    answeredCount,
    totalQuestions,
    isExam,
    examMode,
    timeExpired,
  })
  const handlers = buildFinishDialogHandlers({
    canDismiss: view.canDismiss,
    unanswered: view.unanswered,
    ...lists,
    confirmingSubmit,
    submitting,
    timeExpired,
    onCancel,
    onSubmit: submit,
    onUnconfirmedListed,
    setConfirmingDiscard,
    setConfirmingSubmit,
  })

  return {
    countdown,
    confirmingDiscard,
    confirmingSubmit,
    ...lists,
    ...view,
    ...handlers,
  }
}
