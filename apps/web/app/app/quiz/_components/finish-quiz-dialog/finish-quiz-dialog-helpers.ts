import {
  type QuizMode as DbQuizMode,
  isDiscardableExamMode,
  MODE_LABELS,
} from '@/lib/constants/exam-modes'
import type { SubmitOptions, SubmitResult } from '../../session/_hooks/quiz-submit-handlers'
import { submitStateSentence } from '../../session/_utils/answer-state-text'

export type { SubmitOptions, SubmitResult }

// Hook-free helpers + public types for useFinishQuizDialog. Split out of
// use-finish-quiz-dialog.ts — all React state/effects stay in the hook.

export type UseFinishQuizDialogOpts = {
  open: boolean
  answeredCount: number
  totalQuestions: number
  submitting: boolean
  /** Resolves 'listed' when the Submit stopped to list the questions whose answer state is unknown. */
  // biome-ignore lint/suspicious/noConfusingVoidType: a plain callback may return nothing
  onSubmit: (opts?: SubmitOptions) => void | Promise<SubmitResult | undefined>
  onCancel: () => void
  isExam?: boolean
  examMode?: DbQuizMode
  timeExpired?: boolean
  /** 1-based numbers of questions with a pick that was never confirmed. */
  unconfirmed?: number[]
  /** 1-based numbers of questions whose last save the server refused. */
  refused?: number[]
  /** 1-based numbers of questions whose first answer the server refused. */
  refusedFirst?: number[]
  /** 1-based numbers of questions whose answer the server may or may not hold. */
  unknown?: number[]
  /** Called once when the submit stops to list `unconfirmed`. */
  onUnconfirmedListed?: () => void
}

export type FinishDialogView = {
  unanswered: number
  isInternalExam: boolean
  examLabel: string | null
  title: string
  canDismiss: boolean
  canDiscard: boolean
}

// The hook's return: the pure view fields (via intersection, so they can't drift
// from deriveFinishDialogView's output) plus the stateful countdown/confirm flags
// and the interaction handlers.
export type FinishQuizDialogState = FinishDialogView & {
  unconfirmed: number[]
  refused: number[]
  refusedFirst: number[]
  unknown: number[]
  countdown: number
  confirmingDiscard: boolean
  confirmingSubmit: boolean
  handleClose: () => void
  handleSubmitClick: () => void
  cancelSubmitConfirm: () => void
  openDiscardConfirm: () => void
  cancelDiscardConfirm: () => void
}

// Pure derivation of the dialog's display state from the current opts. No hooks.
export function deriveFinishDialogView(opts: {
  answeredCount: number
  totalQuestions: number
  isExam?: boolean
  examMode?: DbQuizMode
  timeExpired?: boolean
}): FinishDialogView {
  const { answeredCount, totalQuestions, isExam, examMode, timeExpired } = opts
  const unanswered = totalQuestions - answeredCount
  const isInternalExam = !!isExam && examMode === 'internal_exam'
  const examLabel = isExam ? (MODE_LABELS[examMode ?? 'mock_exam'] ?? 'Exam') : null
  const title = isExam ? `Finish ${examLabel}` : 'Finish Quiz'
  // canDismiss gates the backdrop close + Escape close + Return-to-quiz button.
  // Internal exams DO allow dismissing the dialog (student returns to attempt) — discard
  // is the only thing internal_exam disallows. That's gated separately via canDiscard.
  const canDismiss = !(timeExpired && isExam)
  const canDiscard = canDismiss && isDiscardableExamMode(isExam ? examMode : undefined)
  return { unanswered, isInternalExam, examLabel, title, canDismiss, canDiscard }
}

// Pure derivation of the submit button's label from the current action + exam state.
// Kept out of the DialogFooter component so the quiz-domain gating is unit-testable
// without rendering (code-style.md §2 — no business logic in components).
export function getSubmitButtonLabel(opts: {
  isSubmitting: boolean
  isExam?: boolean
  examLabel?: string | null
  answeredCount: number
}): string {
  if (opts.isSubmitting) return 'Submitting...'
  if (opts.isExam) return `Submit ${opts.examLabel ?? 'Exam'}`
  if (opts.answeredCount > 0) return 'Submit Quiz'
  return 'Answer at least one question'
}

export function getSaveButtonLabel(opts: { isSaving: boolean }): string {
  return opts.isSaving ? 'Saving...' : 'Save for Later'
}

export function getDiscardButtonLabel(opts: {
  isExam?: boolean
  examLabel?: string | null
}): string {
  return opts.isExam ? `Discard ${opts.examLabel ?? 'Exam'}` : 'Discard Quiz'
}

export function getReturnButtonLabel(opts: {
  isExam?: boolean
  examLabel?: string | null
}): string {
  return opts.isExam ? `Return to ${opts.examLabel ?? 'Exam'}` : 'Return to Quiz'
}

// Builds the dialog's click handlers over the hook's setters + derived state. No hooks —
// mirrors the builder-factory pattern in session/_hooks/quiz-submit-handlers.ts.
export function buildFinishDialogHandlers(deps: {
  canDismiss: boolean
  unanswered: number
  unconfirmed?: number[]
  refused?: number[]
  refusedFirst?: number[]
  unknown?: number[]
  confirmingSubmit: boolean
  submitting: boolean
  timeExpired?: boolean
  onCancel: () => void
  // biome-ignore lint/suspicious/noConfusingVoidType: a plain callback may return nothing
  onSubmit: () => void | Promise<unknown>
  onUnconfirmedListed?: () => void
  setConfirmingDiscard: (v: boolean) => void
  setConfirmingSubmit: (v: boolean) => void
}) {
  return {
    handleClose() {
      if (!deps.canDismiss || deps.submitting) return
      deps.setConfirmingDiscard(false)
      deps.setConfirmingSubmit(false)
      deps.onCancel()
    },
    handleSubmitClick() {
      deps.setConfirmingDiscard(false)
      if (isSubmitStop(deps)) {
        deps.setConfirmingSubmit(true)
        if (hasUnconfirmed(deps.unconfirmed)) deps.onUnconfirmedListed?.()
        return
      }
      void deps.onSubmit()
    },
    cancelSubmitConfirm() {
      deps.setConfirmingSubmit(false)
      if (hasSubmitIssue({ ...deps, unanswered: 0 })) deps.onCancel()
    },
    openDiscardConfirm() {
      deps.setConfirmingSubmit(false)
      deps.setConfirmingDiscard(true)
    },
    cancelDiscardConfirm() {
      deps.setConfirmingDiscard(false)
    },
  }
}

// The student's own first Submit click stops here; a second click, or an expired timer, submits.
function hasUnconfirmed(unconfirmed?: number[]): unconfirmed is number[] {
  return (unconfirmed?.length ?? 0) > 0
}

function isSubmitStop(opts: {
  unanswered: number
  unconfirmed?: number[]
  refused?: number[]
  refusedFirst?: number[]
  unknown?: number[]
  confirmingSubmit: boolean
  timeExpired?: boolean
}): boolean {
  const hasIssue = hasSubmitIssue(opts)
  return hasIssue && !opts.confirmingSubmit && !opts.timeExpired
}

function hasSubmitIssue(opts: {
  unanswered: number
  unconfirmed?: number[]
  refused?: number[]
  refusedFirst?: number[]
  unknown?: number[]
}): boolean {
  return (
    opts.unanswered > 0 ||
    hasUnconfirmed(opts.unconfirmed) ||
    hasUnconfirmed(opts.refused) ||
    hasUnconfirmed(opts.refusedFirst) ||
    hasUnconfirmed(opts.unknown)
  )
}

export function isSubmitWarningShown(opts: {
  confirmingSubmit: boolean
  unanswered: number
  unconfirmed?: number[]
  refused?: number[]
  refusedFirst?: number[]
  unknown?: number[]
  timeExpired?: boolean
}): boolean {
  const hasIssue = hasSubmitIssue(opts)
  return opts.confirmingSubmit && hasIssue && !opts.timeExpired
}

function joinNumbers(numbers: number[]): string {
  if (numbers.length < 2) return numbers.join('')
  return `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`
}

function unconfirmedSentence(unconfirmed: number[]): string {
  const one = unconfirmed.length === 1
  const who = one
    ? `Question ${unconfirmed[0]} has a pick`
    : `Questions ${joinNumbers(unconfirmed)} have picks`
  return `${who} you did not confirm. A saved answer still counts; a first pick you never confirmed counts as unanswered.`
}

export function getSubmitConfirmMessage(opts: {
  unanswered: number
  unconfirmed?: number[]
  refused?: number[]
  refusedFirst?: number[]
  unknown?: number[]
  isExam?: boolean
}): string {
  const parts: string[] = []
  if (opts.unanswered > 0) {
    const noun = opts.unanswered === 1 ? 'question is' : 'questions are'
    const fate = opts.isExam ? 'marked wrong' : 'skipped'
    parts.push(`${opts.unanswered} ${noun} unanswered and will be ${fate}.`)
  }
  if (hasUnconfirmed(opts.unconfirmed)) parts.push(unconfirmedSentence(opts.unconfirmed))
  if (hasUnconfirmed(opts.refused)) parts.push(submitStateSentence('refusedChange', opts.refused))
  if (hasUnconfirmed(opts.refusedFirst)) {
    parts.push(submitStateSentence('refusedFirst', opts.refusedFirst))
  }
  if (hasUnconfirmed(opts.unknown)) parts.push(submitStateSentence('unknown', opts.unknown))
  return parts.join(' ')
}

export function getDiscardConfirmMessage(isExam?: boolean): string {
  return isExam
    ? "Are you sure? Your progress will be lost. This attempt won't count."
    : 'Are you sure? Your progress will be lost.'
}
