import type { DraftAnswer } from '../../types'
import { type AnswerState, sameDraft } from '../_utils/answer-state'
import type { SaveOutcome } from '../_utils/progress-save'
import type { useQuizSubmit } from './use-quiz-submit'

type RecordAnswer = (draft: Omit<DraftAnswer, 'responseTimeMs'>) => boolean

type Draft = Omit<DraftAnswer, 'responseTimeMs'>

type ExamAnswerDeps = {
  recordAnswer: RecordAnswer
  getQuestionId: () => string
  /** The answer in the buffer for a question: the one on screen, not the stored one. */
  getAnswer: (questionId: string) => DraftAnswer | undefined
  /** The answer the server stored last for a question. */
  getAccepted: (questionId: string) => DraftAnswer | undefined
  rollback: (questionId: string) => DraftAnswer | undefined
  markSaved: (questionId: string, draft?: Draft) => void
  markSaving: (questionId: string) => void
  clearSaving: (questionId: string) => void
  markAnswerState: (questionId: string, state: AnswerState) => void
  onRecorded?: (
    draft: Draft,
    onRefused?: (reason: string) => void,
    onUnknown?: (reason?: string) => void,
  ) => Promise<SaveOutcome | undefined>
  resendAccepted: (questionId: string, draft: Draft) => Promise<SaveOutcome | undefined>
  /** Settles a skipped send the send again did not track: Finish must not wait on it. */
  release: (questionId: string) => void
  /** True while a save call of the question threw and nothing settled it since. */
  isUncertain: (questionId: string) => boolean
}

/** True when `draft` is an answer the server does not hold yet. */
function isNew(draft: Draft | undefined, stored: Draft | undefined): draft is Draft {
  return draft !== undefined && !(stored && sameDraft(draft, stored))
}

/** What each way a send can end does to the screen: refused, unknown, continued without. */
function buildEndHandlers(deps: ExamAnswerDeps) {
  const { rollback, markSaved } = deps

  /**
   * The server refused the new answer: the stored one is put back and shown as saved, and the
   * state keeps both answers and the server's message, if it sent one. An answer on screen that
   * is the stored one leaves nothing to say.
   */
  function onRejected(questionId: string, reason?: string, draft?: Draft) {
    const current = draft ?? deps.getAnswer(questionId)
    const stored = rollback(questionId)
    if (!isNew(current, stored)) return
    if (stored) markSaved(questionId, stored)
    deps.markAnswerState(questionId, {
      kind: 'refused',
      newId: current.selectedOptionId,
      oldId: stored?.selectedOptionId,
      reason,
    })
  }

  /** A save threw and the retry was refused: the server may hold either answer, so the screen keeps its own. */
  function onUnknown(questionId: string, reason?: string, draft?: Draft) {
    const current = draft ?? deps.getAnswer(questionId)
    deps.markAnswerState(questionId, {
      kind: 'unknown',
      newId: current?.selectedOptionId,
      oldId: deps.getAccepted(questionId)?.selectedOptionId,
      reason,
    })
  }

  /**
   * The student continued without the save: the stored answer is sent again, by question id. The
   * state is set after that send settles, so its own saved mark does not end it.
   */
  async function onSkipped(questionId: string, draft?: Draft) {
    // First line: nothing below may settle the entry before the flag is read.
    const uncertain = deps.isUncertain(questionId)
    const current = draft ?? deps.getAnswer(questionId)
    // An uncertain send may be stored: the screen answer is only given up once the stored one is sent again and saved.
    const stored = uncertain ? deps.getAccepted(questionId) : rollback(questionId)
    let certain = !uncertain
    try {
      const resent = stored ? await deps.resendAccepted(questionId, stored) : undefined
      if (uncertain && resent === 'saved') {
        certain = true
        rollback(questionId)
      }
      if (stored && resent === 'saved') markSaved(questionId, stored)
    } finally {
      try {
        if (isNew(current, stored)) {
          deps.markAnswerState(questionId, {
            kind: certain ? 'continued' : 'unknown',
            newId: current.selectedOptionId,
            oldId: stored?.selectedOptionId,
          })
        }
      } finally {
        deps.release(questionId)
      }
    }
  }

  return { onRejected, onUnknown, onSkipped }
}

/**
 * Exam-mode answer handlers: each buffers the answer (no feedback) and reports it when recorded.
 * A refused or skipped save puts the stored answer back and leaves a state saying so; a skipped
 * one is sent again for ITS question. A save that threw and was then refused keeps the screen
 * answer and leaves an unknown state. Names and signatures match the study pipeline's handlers
 * (answer-handler-helpers.ts).
 */
export function buildExamAnswerHandlers(deps: ExamAnswerDeps) {
  const { recordAnswer, getQuestionId, markSaved, markSaving, clearSaving } = deps
  const { onRejected, onUnknown, onSkipped } = buildEndHandlers(deps)

  async function settle(questionId: string, draft: Draft) {
    let reason: string | undefined
    try {
      const outcome = await deps.onRecorded?.(
        draft,
        (message) => {
          reason = message
        },
        (message) => onUnknown(questionId, message, draft),
      )
      if (outcome === 'rejected') onRejected(questionId, reason, draft)
      else if (outcome === 'skipped') await onSkipped(questionId, draft)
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
    onUnknown,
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
