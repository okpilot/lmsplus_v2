import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import type { QuizStateOpts } from '../../session-types'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import type { SendHooks, SendResult } from '../_utils/progress-sync-saves'
import { isAcceptedSend, releaseSkippedAnswer } from '../_utils/unsaved-answers'
import { buildExamAnswerHandlers, pickExamSubmitControls } from './exam-answer-handlers'
import { buildReadBack } from './exam-read-back'
import type { SubmitOptions } from './quiz-submit-handlers'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'
import { useQuizSubmit, useSubmitGate } from './use-quiz-submit'

type Buffer = ReturnType<typeof useExamAnswerBuffer>
type Draft = Omit<DraftAnswer, 'responseTimeMs'>

/** Counts opened and kept changes: the answer control and the keyboard highlight start over on each. */
function useChangeCount(buffer: Buffer) {
  const [changeCount, setChangeCount] = useState(0)
  const startChange = () => {
    buffer.startChange()
    setChangeCount((n) => n + 1)
  }
  const bump = () => setChangeCount((n) => n + 1)
  const keepSaved = () => {
    buffer.keepSaved()
    bump()
  }
  return { changeCount, startChange, keepSaved, bump }
}

/** True when `target` is a question of the quiz other than the one on screen: only then does an open change close. */
function movesToAnotherQuestion(
  opts: Readonly<{ currentIndexRef: React.RefObject<number>; quizOpts: QuizStateOpts }>,
  target: number,
) {
  return (
    target >= 0 &&
    target < opts.quizOpts.questions.length &&
    target !== opts.currentIndexRef.current
  )
}

/** Question moves; moving to another question closes an open change. */
function examNavigation(
  opts: Readonly<{
    currentIndexRef: React.RefObject<number>
    quizOpts: QuizStateOpts
    navigateTo: (idx: number) => void
    navigate: (delta: number) => void
  }>,
  closeChange: () => void,
) {
  return {
    navigateTo: (idx: number) => {
      if (movesToAnotherQuestion(opts, idx)) closeChange()
      opts.navigateTo(idx)
    },
    navigate: (delta: number) => {
      if (movesToAnotherQuestion(opts, opts.currentIndexRef.current + delta)) closeChange()
      opts.navigate(delta)
    },
  }
}

function useExamAnswerHandlers(
  opts: Readonly<
    Pick<
      Parameters<typeof useExamPipeline>[0],
      'quizOpts' | 'getQuestionId' | 'onAnswerRecorded' | 'resendAccepted'
    >
  >,
  buffer: Buffer,
  io: { bump: () => void; isBlocked: () => boolean },
) {
  const { sessionId } = opts.quizOpts
  // The pick ends when the answer is recorded (the student confirmed it, so a later rollback must
  // not show it as unconfirmed) and when a change closes on the option already saved.
  const recordAnswer = (draft: Parameters<Buffer['recordAnswer']>[0]) => {
    const wasChanging = buffer.isChanging(opts.getQuestionId())
    const recorded = buffer.recordAnswer(draft)
    if (recorded || wasChanging) io.bump()
    return recorded
  }
  // The handlers and the read-back need each other: the read-back sends a pin, a send that ends
  // unknown asks for a read-back.
  let readBack: ReturnType<typeof buildReadBack> | undefined
  const handlers = buildExamAnswerHandlers({
    recordAnswer,
    getQuestionId: opts.getQuestionId,
    dispatch: buffer.dispatch,
    markSaving: buffer.markSaving,
    clearSaving: buffer.clearSaving,
    onRecorded: opts.onAnswerRecorded,
    resendAccepted: opts.resendAccepted,
    release: (questionId) => releaseSkippedAnswer(sessionId, questionId),
    readBack: (questionId) => readBack?.readBack(questionId) ?? Promise.resolve(),
  })
  readBack = buildReadBack({
    sessionId,
    isMultipleChoice: (questionId) =>
      opts.quizOpts.questions.find((q) => q.id === questionId)?.question_type === 'multiple_choice',
    isBlocked: io.isBlocked,
    isChanging: buffer.isChanging,
    dispatch: buffer.dispatch,
    getModel: buffer.getModel,
    unknownIds: buffer.unknownIds,
    runPin: handlers.runPin,
  })
  return { handlers, readBack }
}

/** What Finish re-sends report to the models; a re-sent pin keeps its pin flag. */
function resendReports(
  opts: { sessionId: string },
  buffer: Buffer,
  handlers: { onEnd: Handlers['onEnd']; onSkipped: Handlers['onSkipped'] },
) {
  return {
    onSent: (questionId: string, draft: Draft, seq: number) => {
      const pin = isAcceptedSend(opts.sessionId, questionId)
      buffer.dispatch(questionId, { type: 'sent', draft, seq, pin })
    },
    onThrown: (questionId: string, seq: number) =>
      buffer.dispatch(questionId, { type: 'thrown', seq }),
    onEnd: handlers.onEnd,
    onSkipped: handlers.onSkipped,
  }
}

type Handlers = ReturnType<typeof buildExamAnswerHandlers>

/** Finish, Save and Discard of the exam; the student's openers and a Submit that stops to list read the unknown answers back. */
function useExamSubmit(o: {
  opts: Parameters<typeof useExamPipeline>[0]
  buffer: Buffer
  gate: ReturnType<typeof useSubmitGate>
  readBackUnknown: () => void
  ends: { onEnd: Handlers['onEnd']; onSkipped: Handlers['onSkipped'] }
}) {
  const { opts, buffer, gate } = o
  const { sessionId } = opts.quizOpts
  const submit = useQuizSubmit({
    userId: opts.quizOpts.userId,
    sessionId,
    answersRef: buffer.answersRef,
    router: useRouter(),
    isExam: true,
    examMode: opts.quizOpts.examMode,
    gate,
    unknownIds: buffer.unknownIds,
    hasUncertain: buffer.hasUncertain,
    ...resendReports({ sessionId }, buffer, o.ends),
  })
  const handleSubmit = async (submitOpts?: SubmitOptions) => {
    const result = await submit.handleSubmit(submitOpts)
    if (result === 'listed') o.readBackUnknown()
    return result
  }
  // The two student openers read the stored answer of each unknown question; the timer does not.
  const openFinishDialog = () => {
    o.readBackUnknown()
    submit.setShowFinishDialog(true)
  }
  return { ...pickExamSubmitControls(submit, openFinishDialog), handleSubmit }
}

/**
 * Exam-mode answer pipeline: buffers answers locally (no per-answer RPC),
 * delegates Finish, Save and Discard to useQuizSubmit.
 */
export function useExamPipeline(opts: {
  quizOpts: QuizStateOpts
  getQuestionId: () => string
  getAnswerStartTime: () => number
  currentIndexRef: React.RefObject<number>
  navigateTo: (idx: number) => void
  navigate: (delta: number) => void
  onAnswerRecorded?: (draft: Draft, hooks?: SendHooks) => Promise<SendResult | undefined>
  resendAccepted: (
    questionId: string,
    draft: Draft,
    hooks?: SendHooks,
  ) => Promise<SendResult | undefined>
}) {
  const emptyFeedbackRef = useRef<Map<string, AnswerFeedback>>(new Map())
  const gate = useSubmitGate()
  const { sessionId } = opts.quizOpts

  // initialAnswers flows to both study and exam pipelines (both instantiated in use-quiz-state.ts);
  // p = isExam ? exam : study gates which is surfaced, so seeding the unused pipeline is harmless.
  const buffer = useExamAnswerBuffer({
    sessionId,
    getQuestionId: opts.getQuestionId,
    getAnswerStartTime: opts.getAnswerStartTime,
    initialAnswers: opts.quizOpts.initialAnswers,
  })
  const { answers, savedIds, savingIds, changingId, closeChange } = buffer

  const { changeCount, startChange, keepSaved, bump } = useChangeCount(buffer)
  const { handlers, readBack } = useExamAnswerHandlers(opts, buffer, {
    bump,
    isBlocked: gate.blocked,
  })
  const { onEnd, onSkipped, runPin: _runPin, ...answerHandlers } = handlers
  const submitControls = useExamSubmit({
    opts,
    buffer,
    gate,
    readBackUnknown: readBack.readBackUnknown,
    ends: { onEnd, onSkipped },
  })

  return {
    answers,
    savedIds,
    savingIds,
    resolving: buffer.resolving,
    changingId,
    answerStates: buffer.answerStates,
    changeCount,
    startChange,
    keepSaved,
    feedback: emptyFeedbackRef.current,
    // Exam answers are buffered locally (no per-answer RPC), so there is never
    // an in-flight answer to show a spinner for.
    answering: false,
    ...answerHandlers,
    ...examNavigation(opts, closeChange),
    ...submitControls,
  }
}
