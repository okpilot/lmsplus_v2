'use client'

import type { QuizPendingAction } from '../../session/_hooks/use-quiz-submit'
import { ConfirmPanel } from './confirm-panel'
import {
  getDiscardConfirmMessage,
  getSubmitConfirmMessage,
  isSubmitWarningShown,
} from './finish-quiz-dialog-helpers'

type SubmitConfirmProps = {
  confirming: boolean
  timeExpired?: boolean
  unanswered: number
  unconfirmed?: number[]
  refused?: number[]
  refusedFirst?: number[]
  unknown?: number[]
  isExam?: boolean
  submitting: boolean
  pendingAction?: QuizPendingAction
  onSubmit: () => void
  onCancel: () => void
}

export function SubmitConfirm({
  confirming,
  timeExpired,
  unanswered,
  unconfirmed,
  refused,
  refusedFirst,
  unknown,
  isExam,
  submitting,
  pendingAction,
  onSubmit,
  onCancel,
}: Readonly<SubmitConfirmProps>) {
  if (
    !isSubmitWarningShown({
      confirmingSubmit: confirming,
      unanswered,
      unconfirmed,
      refused,
      refusedFirst,
      unknown,
      timeExpired,
    })
  )
    return null
  return (
    <ConfirmPanel
      message={getSubmitConfirmMessage({
        unanswered,
        unconfirmed,
        refused,
        refusedFirst,
        unknown,
        isExam,
      })}
      confirmLabel={pendingAction === 'submit' ? 'Submitting...' : 'Submit anyway'}
      onConfirm={onSubmit}
      onCancel={onCancel}
      submitting={submitting}
      busy={pendingAction === 'submit'}
      variant="warning"
    />
  )
}

type DiscardConfirmProps = {
  confirming: boolean
  canDiscard: boolean
  isExam?: boolean
  submitting: boolean
  pendingAction?: QuizPendingAction
  onDiscard: () => void
  onCancel: () => void
}

export function DiscardConfirm({
  confirming,
  canDiscard,
  isExam,
  submitting,
  pendingAction,
  onDiscard,
  onCancel,
}: Readonly<DiscardConfirmProps>) {
  if (!confirming || !canDiscard) return null
  return (
    <ConfirmPanel
      message={getDiscardConfirmMessage(isExam)}
      confirmLabel={pendingAction === 'discard' ? 'Discarding...' : 'Yes, discard'}
      onConfirm={onDiscard}
      onCancel={onCancel}
      submitting={submitting}
      busy={pendingAction === 'discard'}
      variant="destructive"
    />
  )
}
