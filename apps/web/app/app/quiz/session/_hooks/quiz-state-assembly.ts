import type { SessionQuestion } from '@/app/app/_types/session'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import type { useAnswerEngine } from './use-answer-engine'
import type { useQuizSubmit } from './use-quiz-submit'

/** The answer engine, the submit controls, and navigation that clears the submit error in practice. */
type Pipeline = ReturnType<typeof useAnswerEngine> &
  ReturnType<typeof useQuizSubmit> & {
    navigateTo: (index: number) => void
    navigate: (delta: number) => void
  }

export type AssembleQuizStateInput = {
  nav: { currentIndex: number; seenIndices: Set<number> }
  question: SessionQuestion | undefined
  questionId: string
  questionIds: string[]
  pinnedQuestions: Set<string>
  togglePin: () => void
  saveError?: string | null
  p: Pipeline
  isExam: boolean
  isDiscovery: boolean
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
    stopped: p.stopped,
    handleSubmit: p.handleSubmit,
    handleSave: p.handleSave,
    handleDiscard: p.handleDiscard,
    showFinishDialog: p.showFinishDialog,
    setShowFinishDialog: p.setShowFinishDialog,
  }
}

/** What the save line says about the answers. Discovery saves none. */
function answerSaves({ p, questionIds, isDiscovery }: AssembleQuizStateInput) {
  return {
    unsaved: [...p.answers.values()].filter((a) => a.state === 'sending').length,
    refusedNumbers: questionIds.flatMap((id, i) => (p.refusals.has(id) ? [i + 1] : [])),
    hasAnswers: p.answers.size > 0 && !isDiscovery,
  }
}

/** Pure assembly of the useQuizState() return shape from already-computed values.
 * No hook calls — every input is a value or a callback the caller derived via hooks. */
export function assembleQuizState(input: AssembleQuizStateInput) {
  const { nav, question, questionId, pinnedQuestions, p } = input
  const { answers, feedback } = p
  return {
    currentIndex: nav.currentIndex,
    seenIndices: nav.seenIndices,
    question,
    questionId,
    answeredCount: answers.size,
    existingAnswer: answers.get(questionId),
    resentCount: p.resentCount,
    currentFeedback: feedback.get(questionId) ?? null,
    questionIds: input.questionIds,
    answeredIds: new Set(answers.keys()),
    feedback,
    pinnedQuestions,
    isPinned: pinnedQuestions.has(questionId),
    ...answerHandlers(p),
    navigateTo: p.navigateTo,
    navigate: p.navigate,
    togglePin: input.togglePin,
    error: p.error ?? input.saveError ?? null,
    refusal: p.refusals.get(questionId) ?? null,
    answerSaves: answerSaves(input),
    // The finish dialog reports submit failures only, never a background save or claim error.
    submitError: p.error,
    isExam: input.isExam,
    answerSaved: input.isExam && answers.get(questionId)?.state === 'saved',
    examMode: input.examMode,
    submitting: p.submitting,
    pendingAction: p.pendingAction,
    answering: p.answering,
    ...submitControls(p),
  }
}
