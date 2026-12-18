import type { Draft, Effect, Event } from '../_utils/answer-model'
import type { SendHooks, SendResult } from '../_utils/progress-sync-saves'
import type { useQuizSubmit } from './use-quiz-submit'

type RecordAnswer = (draft: Draft) => boolean

type ExamAnswerDeps = {
  recordAnswer: RecordAnswer
  getQuestionId: () => string
  /** Runs an event on the question's model and returns the effects the caller must run. */
  dispatch: (questionId: string, event: Event) => Effect[]
  markSaving: (questionId: string) => void
  clearSaving: (questionId: string) => void
  onRecorded?: (draft: Draft, hooks?: SendHooks) => Promise<SendResult | undefined>
  resendAccepted: (
    questionId: string,
    draft: Draft,
    hooks?: SendHooks,
  ) => Promise<SendResult | undefined>
  /** Settles a skipped send the send again did not track: Finish must not wait on it. */
  release: (questionId: string) => void
  /** Reads the stored answer of a question whose state is unknown. */
  readBack: (questionId: string) => Promise<void>
}

/** The model event for how a send ended; a skipped send goes through `onSkipped`. */
function outcomeEvent(result: SendResult): Event | undefined {
  const { seq } = result
  switch (result.outcome) {
    case 'saved':
      return { type: 'saved', seq }
    case 'stale':
      return { type: 'stale', seq }
    case 'rejected':
      return { type: 'rejected', seq, refusal: result.refusal ?? { sameResult: false } }
    case 'failed':
      return { type: 'failed', seq }
    default:
      return undefined
  }
}

/** What each way a send can end does to the model, and the pin that follows Continue without it. */
export function buildEndHandlers(deps: ExamAnswerDeps) {
  const { dispatch } = deps

  /** Runs the effects of an event that end a send: a read-back; a pin only ever comes from Continue without it or a read-back. */
  function runEffects(questionId: string, effects: Effect[]) {
    if (effects.some((e) => 'readBack' in e)) void deps.readBack(questionId)
  }

  /**
   * Sends the answer the server holds again, with a new seq. `ownsLock`: this call takes and
   * releases the question's lock; otherwise the read-back that called it does.
   */
  async function runPin(questionId: string, pin: Draft, o: { ownsLock: boolean }) {
    dispatch(questionId, o.ownsLock ? { type: 'lock', pin } : { type: 'lockPin', pin })
    try {
      const result = await deps.resendAccepted(questionId, pin, {
        onSent: (seq) => dispatch(questionId, { type: 'sent', draft: pin, seq, pin: true }),
        onThrown: (seq) => dispatch(questionId, { type: 'thrown', seq }),
      })
      const event = result && outcomeEvent(result)
      if (event) dispatch(questionId, event)
    } finally {
      if (o.ownsLock) dispatch(questionId, { type: 'unlock' })
    }
  }

  /** A send ended, other than by Continue without it. */
  function onEnd(questionId: string, result: SendResult) {
    const event = outcomeEvent(result)
    if (event) runEffects(questionId, dispatch(questionId, event))
  }

  /**
   * The student continued without the save: the model answers with the stored answer sent again,
   * under the lock. The ledger entry is released last, then a read-back, if the model asks for one.
   */
  async function onSkipped(questionId: string, seq: number) {
    let effects: Effect[] = []
    try {
      effects = dispatch(questionId, { type: 'skipped', seq })
      const pin = effects.find((e): e is { pin: Draft } => 'pin' in e)
      if (pin) await runPin(questionId, pin.pin, { ownsLock: true })
    } finally {
      deps.release(questionId)
    }
    runEffects(questionId, effects)
  }

  return { runPin, onEnd, onSkipped }
}

/**
 * Exam-mode answer handlers: each buffers the answer (no feedback) and reports it when recorded.
 * Every send reports to the question's model, which decides what the screen shows. Names and
 * signatures match the study pipeline's handlers (answer-handler-helpers.ts).
 */
export function buildExamAnswerHandlers(deps: ExamAnswerDeps) {
  const { recordAnswer, getQuestionId, markSaving, clearSaving, dispatch } = deps
  const ends = buildEndHandlers(deps)

  async function settle(questionId: string, draft: Draft) {
    try {
      const result = await deps.onRecorded?.(draft, {
        onSent: (seq) => dispatch(questionId, { type: 'sent', draft, seq, pin: false }),
        onThrown: (seq) => dispatch(questionId, { type: 'thrown', seq }),
      })
      if (!result) return
      if (result.outcome === 'skipped') await ends.onSkipped(questionId, result.seq)
      else ends.onEnd(questionId, result)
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
    ...ends,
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
export function pickExamSubmitControls(
  submit: ReturnType<typeof useQuizSubmit>,
  openFinishDialog: () => void,
) {
  return {
    openFinishDialog,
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
