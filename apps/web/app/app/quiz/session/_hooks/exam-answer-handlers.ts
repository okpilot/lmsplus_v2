import type { DraftAnswer } from '../../types'
import type { SaveOutcome } from '../_utils/progress-save'
import type { useQuizSubmit } from './use-quiz-submit'

type RecordAnswer = (draft: Omit<DraftAnswer, 'responseTimeMs'>) => boolean

type Draft = Omit<DraftAnswer, 'responseTimeMs'>

/**
 * Exam-mode answer handlers: each buffers the answer (no feedback) and reports it when recorded.
 * A refused or skipped save puts the stored answer back; a skipped one is sent again for ITS
 * question. Names and signatures match the study pipeline's handlers (answer-handler-helpers.ts).
 */
export function buildExamAnswerHandlers(deps: {
  recordAnswer: RecordAnswer
  getQuestionId: () => string
  rollback: (questionId: string) => DraftAnswer | undefined
  markSaved: (questionId: string, draft?: Draft) => void
  markSaving: (questionId: string) => void
  clearSaving: (questionId: string) => void
  markRefused: (questionId: string, reason: string) => void
  onRecorded?: (
    draft: Draft,
    onRefused?: (reason: string) => void,
  ) => Promise<SaveOutcome | undefined>
  resendAccepted: (questionId: string, draft: Draft) => Promise<SaveOutcome | undefined>
  /** Settles a skipped send the send again did not track: Finish must not wait on it. */
  release: (questionId: string) => void
}) {
  const { recordAnswer, getQuestionId, rollback, markSaved, markSaving, clearSaving } = deps

  /** The server refused the new answer: the stored one is put back, no saved mark is shown, and a message from the server is kept as the reason. */
  function onRejected(questionId: string, reason?: string) {
    if (reason !== undefined) deps.markRefused(questionId, reason)
    rollback(questionId)
  }

  /** The student continued without the save: the stored answer is sent again, by question id. */
  async function onSkipped(questionId: string) {
    const stored = rollback(questionId)
    if (!stored) return
    try {
      if ((await deps.resendAccepted(questionId, stored)) === 'saved') markSaved(questionId, stored)
    } finally {
      deps.release(questionId)
    }
  }

  async function settle(questionId: string, draft: Draft) {
    try {
      const outcome = await deps.onRecorded?.(draft, (reason) =>
        deps.markRefused(questionId, reason),
      )
      if (outcome === 'rejected') onRejected(questionId)
      else if (outcome === 'skipped') await onSkipped(questionId)
      else if (outcome === 'saved') markSaved(questionId, draft)
    } finally {
      clearSaving(questionId)
    }
  }

  function record(draft: Draft): Promise<boolean> {
    const questionId = getQuestionId()
    const recorded = recordAnswer(draft)
    if (recorded) {
      markSaving(questionId)
      void settle(questionId, draft)
    }
    return Promise.resolve(recorded)
  }

  return {
    onRejected,
    onSkipped,
    handleSelectAnswer: (optionId: string) => record({ selectedOptionId: optionId }),
    handleTextAnswer: (text: string) => record({ responseText: text }),
    handleDialogFillAnswer: (blankAnswers: { index: number; text: string }[]) =>
      record({ blankAnswers }),
    handleOrderingAnswer: (order: string[]) => record({ order }),
    handleDiagramLabelAnswer: (mapping: { zoneId: string; labelId: string }[]) =>
      mapping.length === 0 ? Promise.resolve(false) : record({ mapping }),
  }
}

/** The submit/save/discard surface of the exam pipeline, picked from useQuizSubmit's result. */
export function pickExamSubmitControls(submit: ReturnType<typeof useQuizSubmit>) {
  return {
    submitted: submit.submitted,
    error: submit.error,
    submitting: submit.submitting,
    pendingAction: submit.pendingAction,
    handleSubmit: submit.handleSubmit,
    handleSave: submit.handleSave,
    handleDiscard: submit.handleDiscard,
    showFinishDialog: submit.showFinishDialog,
    setShowFinishDialog: submit.setShowFinishDialog,
  }
}
