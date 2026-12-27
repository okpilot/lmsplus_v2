import { useRouter } from 'next/navigation'
import { useMemo } from 'react'
import type { QuizStateOpts } from '../../session-types'
import { checkSender, saveSender } from './answer-senders'
import { assembleQuizState } from './quiz-state-assembly'
import { useAnswerEngine } from './use-answer-engine'
import { useProgressSync } from './use-progress-sync'
import { useQuizSubmit } from './use-quiz-submit'

export type QuizState = ReturnType<typeof useQuizState>

export function useQuizState(opts: QuizStateOpts) {
  const { userId, sessionId, examMode } = opts
  const isExam = opts.mode === 'exam'
  const router = useRouter()
  const sync = useProgressSync(opts)
  const { nav } = sync
  const question = opts.questions[nav.currentIndex]
  const questionId = question?.id ?? ''

  const engine = useAnswerEngine({
    questionId,
    visitStartedAt: nav.answerStartTime,
    sender: isExam ? saveSender(sync.saveAnswer) : checkSender(sessionId),
    initialAnswers: opts.initialAnswers,
    // No answer key during an exam (R-ASSESS-04).
    initialFeedback: isExam ? undefined : opts.initialFeedback,
  })
  const { answersRef, dropAnswer } = engine
  const submit = useQuizSubmit({
    userId,
    sessionId,
    answersRef,
    router,
    isExam,
    examMode,
    dropAnswer,
  })
  const navigateTo = (index: number) => {
    if (index < 0 || index >= opts.questions.length) return
    engine.clearError()
    nav.navigateTo(index)
  }
  const questionIds = useMemo(() => opts.questions.map((q) => q.id), [opts.questions])

  return assembleQuizState({
    nav,
    question,
    questionId,
    answers: engine.answers,
    feedback: engine.feedback,
    questionIds,
    pinnedQuestions: sync.pinnedQuestions,
    togglePin: () => sync.togglePin(questionId),
    saveError: sync.saveError,
    finishError: submit.error,
    p: {
      ...submit,
      ...engine,
      navigateTo,
      navigate: (delta: number) => navigateTo(nav.currentIndex + delta),
    },
    isExam,
    examMode,
  })
}
