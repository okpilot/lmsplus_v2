import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import type { QuizStateOpts } from '../../session-types'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import type { SaveOutcome } from '../_utils/progress-save'
import { isAnswerUncertain, releaseSkippedAnswer } from '../_utils/unsaved-answers'
import { buildExamAnswerHandlers, pickExamSubmitControls } from './exam-answer-handlers'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'
import { useQuizSubmit } from './use-quiz-submit'

type Buffer = ReturnType<typeof useExamAnswerBuffer>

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
  bump: () => void,
) {
  // A skipped send with no stored answer to fall back to is settled here; Finish must not wait on it.
  const rollback = (questionId: string) => {
    const stored = buffer.rollback(questionId)
    if (!stored) releaseSkippedAnswer(opts.quizOpts.sessionId, questionId)
    return stored
  }
  // The pick ends when the answer is recorded (the student confirmed it, so a later rollback must
  // not show it as unconfirmed) and when a change closes on the option already saved.
  const recordAnswer = (draft: Parameters<Buffer['recordAnswer']>[0]) => {
    const wasChanging = buffer.isChanging(opts.getQuestionId())
    const recorded = buffer.recordAnswer(draft)
    if (recorded || wasChanging) bump()
    return recorded
  }
  return buildExamAnswerHandlers({
    recordAnswer,
    getQuestionId: opts.getQuestionId,
    getAnswer: (questionId: string) => buffer.answersRef.current.get(questionId),
    getAccepted: buffer.getAccepted,
    rollback,
    markSaved: buffer.markSaved,
    markSaving: buffer.markSaving,
    clearSaving: buffer.clearSaving,
    markAnswerState: buffer.markAnswerState,
    onRecorded: opts.onAnswerRecorded,
    resendAccepted: opts.resendAccepted,
    release: (questionId) => releaseSkippedAnswer(opts.quizOpts.sessionId, questionId),
    isUncertain: (questionId) => isAnswerUncertain(opts.quizOpts.sessionId, questionId),
  })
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
  onAnswerRecorded?: (
    draft: Omit<DraftAnswer, 'responseTimeMs'>,
    onRefused?: (reason: string) => void,
    onUnknown?: (reason?: string) => void,
  ) => Promise<SaveOutcome | undefined>
  resendAccepted: (
    questionId: string,
    draft: Omit<DraftAnswer, 'responseTimeMs'>,
  ) => Promise<SaveOutcome | undefined>
}) {
  const router = useRouter()
  const emptyFeedbackRef = useRef<Map<string, AnswerFeedback>>(new Map())

  // initialAnswers flows to both study and exam pipelines (both instantiated in use-quiz-state.ts);
  // p = isExam ? exam : study gates which is surfaced, so seeding the unused pipeline is harmless.
  const buffer = useExamAnswerBuffer({
    getQuestionId: opts.getQuestionId,
    getAnswerStartTime: opts.getAnswerStartTime,
    initialAnswers: opts.quizOpts.initialAnswers,
  })
  const { answers, answersRef, savedIds, savingIds, changingId, closeChange } = buffer
  const { sessionId } = opts.quizOpts

  const { changeCount, startChange, keepSaved, bump } = useChangeCount(buffer)
  const { onRejected, onSkipped, onUnknown, ...answerHandlers } = useExamAnswerHandlers(
    opts,
    buffer,
    bump,
  )

  const submit = useQuizSubmit({
    userId: opts.quizOpts.userId,
    sessionId,
    answersRef,
    router,
    isExam: true,
    examMode: opts.quizOpts.examMode,
    onRejected,
    onUnknown,
    onSaved: buffer.markSaved,
    onSkipped,
  })

  return {
    answers,
    savedIds,
    savingIds,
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
    ...pickExamSubmitControls(submit),
  }
}
