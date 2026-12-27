import type { SessionQuestion } from '@/app/app/_types/session'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import type { useAnswerEngine } from './use-answer-engine'
import type { useQuizSubmit } from './use-quiz-submit'

/** The answer engine with its error, the submit controls, and navigation that clears that error. */
type Pipeline = ReturnType<typeof useAnswerEngine> &
  Omit<ReturnType<typeof useQuizSubmit>, 'error'> & {
    navigateTo: (index: number) => void
    navigate: (delta: number) => void
  }

export type AssembleQuizStateInput = {
  nav: { currentIndex: number; seenIndices: Set<number> }
  question: SessionQuestion | undefined
  questionId: string
  answers: Map<string, DraftAnswer>
  questionIds: string[]
  pinnedQuestions: Set<string>
  togglePin: () => void
  saveError?: string | null
  finishError?: string | null
  feedback: Map<string, AnswerFeedback>
  p: Pipeline
  isExam: boolean
  examMode?: DbQuizMode
}

/** Answer-entry callbacks, passed through from the engine. */
function answerHandlers(p: Pipeline) {
  return {
    handleSelectAnswer: p.handleSelectAnswer,
    handleTextAnswer: p.handleTextAnswer,
    handleDialogFillAnswer: p.handleDialogFillAnswer,
    handleOrderingAnswer: p.handleOrderingAnswer,
    handleDiagramLabelAnswer: p.handleDiagramLabelAnswer,
  }
}

/** Submit/save/discard callbacks and finish-dialog state. */
function submitControls(p: Pipeline) {
  return {
    submitted: p.submitted,
    handleSubmit: p.handleSubmit,
    handleSave: p.handleSave,
    handleDiscard: p.handleDiscard,
    showFinishDialog: p.showFinishDialog,
    setShowFinishDialog: p.setShowFinishDialog,
  }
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
    error: p.error ?? input.saveError ?? input.finishError ?? null,
    // The finish dialog reports submit/check failures only, never a background save or claim error.
    submitError: input.finishError ?? p.error ?? null,
    isExam: input.isExam,
    answerSaved: input.isExam && p.savedIds.has(questionId),
    examMode: input.examMode,
    submitting: p.submitting,
    pendingAction: p.pendingAction,
    answering: p.answering,
    ...submitControls(p),
  }
}
