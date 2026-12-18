import { optionLetter } from '@/app/app/_components/answer-options'
import type { SessionQuestion } from '@/app/app/_types/session'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import type { AnswerState } from '../_utils/answer-state'
import { sendingText } from '../_utils/answer-state-text'
import type { useAnswerPipeline } from './use-answer-pipeline'
import type { useExamPipeline } from './use-exam-state'

/** Whichever answer pipeline is active — exam (buffered) or study (per-answer RPC).
 * Both hooks return a structurally compatible shape for the fields read here. */
type ActivePipeline = ReturnType<typeof useExamPipeline> | ReturnType<typeof useAnswerPipeline>

export type AssembleQuizStateInput = {
  nav: { currentIndex: number; seenIndices: Set<number> }
  question: SessionQuestion | undefined
  questionId: string
  answers: Map<string, DraftAnswer>
  questionIds: string[]
  pinnedQuestions: Set<string>
  togglePin: () => void
  saveError?: string | null
  /** The pipeline's feedback, seeded from the server load. */
  feedback: Map<string, AnswerFeedback>
  p: ActivePipeline
  isExam: boolean
  examMode?: DbQuizMode
}

/** Answer-entry callbacks, passed through from the active pipeline. */
function answerHandlers(p: ActivePipeline) {
  return {
    handleSelectAnswer: p.handleSelectAnswer,
    handleTextAnswer: p.handleTextAnswer,
    handleDialogFillAnswer: p.handleDialogFillAnswer,
    handleOrderingAnswer: p.handleOrderingAnswer,
    handleDiagramLabelAnswer: p.handleDiagramLabelAnswer,
  }
}

/** Submit/save/discard callbacks and finish-dialog state from the active pipeline. */
function submitControls(p: ActivePipeline) {
  return {
    submitted: p.submitted,
    handleSubmit: p.handleSubmit,
    handleSave: p.handleSave,
    handleDiscard: p.handleDiscard,
    showFinishDialog: p.showFinishDialog,
    setShowFinishDialog: p.setShowFinishDialog,
    // The exam opener reads the stored answer of each unknown question first; study just opens.
    openFinishDialog:
      'openFinishDialog' in p ? p.openFinishDialog : () => p.setShowFinishDialog(true),
  }
}

const noop = () => {}
const NO_STATES: ReadonlyMap<string, AnswerState> = new Map()
const practiceChange = {
  changing: false,
  canChange: false,
  changeCount: 0,
  startChange: noop,
  keepSaved: noop,
}

/** The exam answer-change state of the question on screen; practice never changes an answer. */
function changeState(input: AssembleQuizStateInput) {
  const { p, questionId, question, answers } = input
  if (!input.isExam || !('changingId' in p)) return practiceChange
  const changing = p.changingId === questionId
  return {
    changing,
    canChange:
      question?.question_type === 'multiple_choice' &&
      answers.has(questionId) &&
      !changing &&
      !p.savingIds.has(questionId) &&
      !p.resolving.has(questionId),
    changeCount: p.changeCount,
    startChange: p.startChange,
    keepSaved: p.keepSaved,
  }
}

/** "Sending answer B…" while the save of the question on screen, or the pin that resolves it, is in flight; null otherwise. */
function savingTextFor(input: AssembleQuizStateInput): string | null {
  const { p, questionId, question, answers } = input
  if (!input.isExam || !('savingIds' in p)) return null
  const options = question?.options ?? []
  const pin = p.resolving.get(questionId)
  if (pin) return sendingText(optionLetter(options, pin.selectedOptionId))
  if (!p.savingIds.has(questionId)) return null
  return sendingText(optionLetter(options, answers.get(questionId)?.selectedOptionId))
}

/** Pure assembly of the useQuizState() return shape from already-computed values.
 * No hook calls — every input is a value or a callback the caller derived via hooks. */
export function assembleQuizState(input: AssembleQuizStateInput) {
  const { nav, question, questionId, answers, pinnedQuestions, p } = input
  return {
    currentIndex: nav.currentIndex,
    seenIndices: nav.seenIndices,
    question,
    questionId,
    answeredCount: answers.size,
    answers,
    existingAnswer: answers.get(questionId),
    currentFeedback: input.feedback.get(questionId) ?? null,
    questionIds: input.questionIds,
    answeredIds: new Set(answers.keys()),
    feedback: input.feedback,
    pinnedQuestions,
    isPinned: pinnedQuestions.has(questionId),
    ...answerHandlers(p),
    navigateTo: p.navigateTo,
    navigate: p.navigate,
    togglePin: input.togglePin,
    error: p.error ?? input.saveError ?? null,
    // The finish dialog reports submit/check failures only, never a background save or claim error.
    submitError: p.error ?? null,
    isExam: input.isExam,
    ...changeState(input),
    answerStates: input.isExam && 'answerStates' in p ? p.answerStates : NO_STATES,
    savingText: savingTextFor(input),
    answerSaved: input.isExam && 'savedIds' in p && p.savedIds.has(questionId),
    examMode: input.examMode,
    submitting: p.submitting,
    pendingAction: p.pendingAction,
    answering: p.answering,
    ...submitControls(p),
  }
}
