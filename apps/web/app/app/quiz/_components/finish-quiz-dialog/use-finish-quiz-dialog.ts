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

export function useFinishQuizDialog(
  opts: Readonly<UseFinishQuizDialogOpts>,
): FinishQuizDialogState {
  const { open, answeredCount, totalQuestions, submitting, onSubmit, onCancel } = opts
  const { isExam, examMode, timeExpired } = opts
  const unconfirmed = opts.unconfirmed ?? NO_PICKS
  const refused = opts.refused ?? NO_PICKS
  const refusedFirst = opts.refusedFirst ?? NO_PICKS
  const onUnconfirmedListed = opts.onUnconfirmedListed ?? noop

  const [confirmingDiscard, setConfirmingDiscard] = useState(false)
  const [confirmingSubmit, setConfirmingSubmit] = useState(false)
  const countdown = useAutoSubmitCountdown({
    active: open && !!timeExpired && !!isExam,
    seconds: 10,
    submitting,
    onSubmit,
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
    unconfirmed,
    refused,
    refusedFirst,
    confirmingSubmit,
    submitting,
    timeExpired,
    onCancel,
    onSubmit,
    onUnconfirmedListed,
    setConfirmingDiscard,
    setConfirmingSubmit,
  })

  return {
    countdown,
    confirmingDiscard,
    confirmingSubmit,
    unconfirmed,
    refused,
    refusedFirst,
    ...view,
    ...handlers,
  }
}
