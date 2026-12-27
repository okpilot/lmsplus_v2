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
  isExam?: boolean
  submitting: boolean
  pendingAction?: QuizPendingAction
  onSubmit: () => void
  onCancel: () => void
  unavailableId?: string
}

export function SubmitConfirm({
  confirming,
  timeExpired,
  unanswered,
  isExam,
  submitting,
  pendingAction,
  onSubmit,
  onCancel,
  unavailableId,
}: Readonly<SubmitConfirmProps>) {
  if (!isSubmitWarningShown({ confirmingSubmit: confirming, unanswered, timeExpired })) return null
  return (
    <ConfirmPanel
      message={getSubmitConfirmMessage({ unanswered, isExam })}
      confirmLabel={pendingAction === 'submit' ? 'Submitting...' : 'Submit anyway'}
      onConfirm={onSubmit}
      onCancel={onCancel}
      unavailableId={unavailableId}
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
  unavailableId?: string
}

export function DiscardConfirm({
  confirming,
  canDiscard,
  isExam,
  submitting,
  pendingAction,
  onDiscard,
  onCancel,
  unavailableId,
}: Readonly<DiscardConfirmProps>) {
  if (!confirming || !canDiscard) return null
  return (
    <ConfirmPanel
      message={getDiscardConfirmMessage(isExam)}
      confirmLabel={pendingAction === 'discard' ? 'Discarding...' : 'Yes, discard'}
      onConfirm={onDiscard}
      onCancel={onCancel}
      unavailableId={unavailableId}
      submitting={submitting}
      busy={pendingAction === 'discard'}
      variant="destructive"
    />
  )
}
